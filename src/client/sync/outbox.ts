import type { Table } from 'dexie';
import { BackupError, validateSnapshotIntegrity } from '../../shared/backup';
import { SYNC_ENTITY_ORDER, type SyncEntityName } from '../../shared/constants';
import { syncedSnapshotV1Schema, type SyncedSnapshotV1 } from '../../shared/schema';
import {
  SYNC_ENTITY_SCHEMAS,
  SYNC_PURGE_RETENTION_DAYS,
  SYNC_REVERSE_ENTITY_ORDER,
  compareLww,
  normalizeUtcIso,
  sortPushRecordsTopologically,
  type SyncEntityMap,
  type SyncPushRecord,
} from '../../shared/sync';
import type { FinPulseDatabase } from '../db';
import {
  DIRTY_OUTBOX_PREFIX,
  LOCAL_STATE_KEYS,
  getAppDb,
  getOrCreateDeviceId,
} from '../storage/local-state';
import { stripRefsFromPendingCloudPurgeQueue } from '../storage/pending-purge-queue';

const MS_PER_DAY = 86_400_000;
const MAX_REPEAT_PURGE_PASSES = 10;

export type SyncedRecordDraft<K extends SyncEntityName> = Omit<
  SyncEntityMap[K],
  'createdAt' | 'updatedAt' | 'deletedAt' | 'deviceId' | 'syncSeq'
> & {
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
  deviceId?: string;
  syncSeq?: number;
};

export type SyncedBatchWriteOp = {
  [K in SyncEntityName]: { table: K; record: SyncedRecordDraft<K> };
}[SyncEntityName];

export interface SyncedRecordRef {
  table: SyncEntityName;
  id: string;
}

export interface DirtyOutboxEntry {
  table: SyncEntityName;
  id: string;
  updatedAt: string;
  mutationToken: string;
  rejectedToken?: string;
  rejectedReason?: string;
  rejectedMessage?: string;
}

export interface HydratedDirtyEntry extends DirtyOutboxEntry {
  record: SyncPushRecord;
}

export interface LocalBootstrapState {
  completed: boolean;
  lastSyncedSeq: number;
  lastSyncedAt: string | null;
}

export interface LocalPurgeResult {
  cutoffIso: string;
  retentionDays: number;
  purgedTotal: number;
  purgedByTable: Record<string, number>;
}

export interface LocalPermanentDeleteResult {
  purgedTotal: number;
  purgedByTable: Record<string, number>;
  purgedRefs: SyncedRecordRef[];
  /**
   * Tombstone records that had pending `dirty:*` flags (or `syncSeq > 0`) when purged locally.
   * Push these tombstones BEFORE calling `POST /api/sync/purge-items` so D1 never keeps
   * zombie `deleted_at IS NULL` rows after immediate or offline permanent deletion.
   */
  capturedTombstones: SyncPushRecord[];
}

export interface SyncTableMergeStats {
  inserted: number;
  updated: number;
  skipped: number;
  conflictsResolved: number;
}

export interface SyncMergeSnapshotResult {
  insertedCount: number;
  updatedCount: number;
  skippedCount: number;
  conflictResolvedCount: number;
  totalProcessed: number;
  byTable: Record<SyncEntityName, SyncTableMergeStats>;
}

export interface SyncReplaceSnapshotResult {
  replacedTotal: number;
  dirtyMarkedCount: number;
  byTable: Record<SyncEntityName, number>;
}

export interface SyncOutboxOptions {
  getDeviceId?: () => Promise<string>;
  now?: () => Date;
  idTokenFactory?: () => string;
  onMutated?: () => void;
}

export function makeDirtyKey(table: SyncEntityName, id: string): string {
  return `${DIRTY_OUTBOX_PREFIX}${table}:${id}`;
}

export function getDexieTable<K extends SyncEntityName>(
  db: FinPulseDatabase,
  table: K,
): Table<SyncEntityMap[K], string> {
  return db[table] as unknown as Table<SyncEntityMap[K], string>;
}

function getAllSyncedTables(db: FinPulseDatabase) {
  return SYNC_ENTITY_ORDER.map((name) => getDexieTable(db, name));
}

export function isDirtyOutboxEntry(value: unknown): value is DirtyOutboxEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj['table'] === 'string' &&
    (SYNC_ENTITY_ORDER as readonly string[]).includes(obj['table']) &&
    typeof obj['id'] === 'string' &&
    typeof obj['updatedAt'] === 'string' &&
    typeof obj['mutationToken'] === 'string'
  );
}

function makeDirtyValue(
  table: SyncEntityName,
  id: string,
  nowIso: string,
  mutationToken: string,
): { key: string; value: DirtyOutboxEntry; updatedAt: string } {
  return {
    key: makeDirtyKey(table, id),
    value: { table, id, updatedAt: nowIso, mutationToken },
    updatedAt: nowIso,
  };
}

function collectReferencedIds(
  rowsByTable: Map<SyncEntityName, Array<Record<string, unknown>>>,
  targetTable: SyncEntityName,
  isMatchingDebtTxCandidate: (tx: Record<string, unknown>) => boolean,
): Set<string> {
  const refs = new Set<string>();
  const addRef = (val: unknown) => {
    if (typeof val === 'string') {
      refs.add(val);
    }
  };

  if (targetTable === 'debtEntries') {
    // Mirror server purge.ts: break the mutual debt_entries <-> debt_movement transactions
    // cycle by ignoring transactions that are themselves being purged in this same pass.
    for (const tx of rowsByTable.get('transactions') ?? []) {
      if (!isMatchingDebtTxCandidate(tx)) {
        addRef(tx['sourceDebtEntryId']);
      }
    }
  } else if (targetTable === 'transactions') {
    for (const tx of rowsByTable.get('transactions') ?? []) {
      addRef(tx['linkedParentTransactionId']);
    }
    for (const sp of rowsByTable.get('transactionSplits') ?? []) {
      addRef(sp['transactionId']);
    }
    for (const occ of rowsByTable.get('recurringOccurrences') ?? []) {
      addRef(occ['linkedTransactionId']);
    }
    for (const debt of rowsByTable.get('debtEntries') ?? []) {
      addRef(debt['linkedTransactionId']);
    }
  } else if (targetTable === 'recurringRules') {
    for (const occ of rowsByTable.get('recurringOccurrences') ?? []) {
      addRef(occ['ruleId']);
    }
    for (const tx of rowsByTable.get('transactions') ?? []) {
      addRef(tx['recurringRuleId']);
    }
  } else if (targetTable === 'tuitionStudents') {
    for (const tx of rowsByTable.get('transactions') ?? []) {
      addRef(tx['tuitionStudentId']);
    }
  } else if (targetTable === 'contacts') {
    for (const debt of rowsByTable.get('debtEntries') ?? []) {
      addRef(debt['contactId']);
    }
  } else if (targetTable === 'wallets') {
    for (const ts of rowsByTable.get('tuitionStudents') ?? []) {
      addRef(ts['defaultWalletId']);
    }
    for (const rr of rowsByTable.get('recurringRules') ?? []) {
      addRef(rr['defaultWalletId']);
    }
    for (const tx of rowsByTable.get('transactions') ?? []) {
      addRef(tx['walletId']);
      addRef(tx['targetWalletId']);
    }
    for (const qt of rowsByTable.get('quickTemplates') ?? []) {
      addRef(qt['walletId']);
    }
    for (const de of rowsByTable.get('debtEntries') ?? []) {
      addRef(de['walletId']);
    }
  } else if (targetTable === 'categories') {
    for (const cat of rowsByTable.get('categories') ?? []) {
      addRef(cat['parentId']);
    }
    for (const rr of rowsByTable.get('recurringRules') ?? []) {
      addRef(rr['subCategoryId']);
    }
    for (const tx of rowsByTable.get('transactions') ?? []) {
      addRef(tx['subCategoryId']);
    }
    for (const sp of rowsByTable.get('transactionSplits') ?? []) {
      addRef(sp['subCategoryId']);
    }
    for (const qt of rowsByTable.get('quickTemplates') ?? []) {
      addRef(qt['subCategoryId']);
    }
    for (const cr of rowsByTable.get('categoryReallocations') ?? []) {
      addRef(cr['fromSubCategoryId']);
      addRef(cr['toSubCategoryId']);
    }
  }

  return refs;
}

export interface SyncOutbox {
  putSyncedRecord: <K extends SyncEntityName>(
    table: K,
    draft: SyncedRecordDraft<K>,
  ) => Promise<SyncEntityMap[K]>;
  putSyncedRecordsBatch: (ops: readonly SyncedBatchWriteOp[]) => Promise<SyncPushRecord[]>;
  softDeleteSyncedRecord: <K extends SyncEntityName>(
    table: K,
    id: string,
  ) => Promise<SyncEntityMap[K] | null>;
  softDeleteSyncedRecordsBatch: (refs: readonly SyncedRecordRef[]) => Promise<SyncPushRecord[]>;
  restoreSyncedRecord: <K extends SyncEntityName>(
    table: K,
    id: string,
  ) => Promise<SyncEntityMap[K] | null>;
  markAllSyncedRecordsDirty: () => Promise<number>;
  listDirtyEntries: (options?: { includeRejected?: boolean }) => Promise<HydratedDirtyEntry[]>;
  countDirtyEntries: () => Promise<number>;
  countRejectedEntries: () => Promise<number>;
  purgeExpiredLocalTombstones: (retentionDays?: number) => Promise<LocalPurgeResult>;
  permanentlyDeleteLocalTombstones: (
    refs: readonly SyncedRecordRef[],
  ) => Promise<LocalPermanentDeleteResult>;
  mergeSyncedSnapshot: (snapshot: SyncedSnapshotV1) => Promise<SyncMergeSnapshotResult>;
  replaceSyncedSnapshot: (snapshot: SyncedSnapshotV1) => Promise<SyncReplaceSnapshotResult>;
  readBootstrapState: () => Promise<LocalBootstrapState>;
  notifyExternalMutation: () => void;
  subscribeToOutboxMutations: (listener: () => void) => () => void;
}

/**
 * Canonical transactional Dexie mutation/outbox gateway.
 * Every synced write in Phases 5–12 MUST route through this helper so `updatedAt`,
 * `deviceId`, `mutationToken`, `pendingCount`, and debounced sync triggers never drift.
 */
export function createSyncOutbox(db: FinPulseDatabase, options?: SyncOutboxOptions): SyncOutbox {
  const listeners = new Set<() => void>();
  const getDeviceId = options?.getDeviceId ?? (() => getOrCreateDeviceId(db));
  const now = options?.now ?? (() => new Date());
  const nextToken = options?.idTokenFactory ?? (() => crypto.randomUUID());

  const emitMutated = () => {
    options?.onMutated?.();
    for (const listener of listeners) {
      listener();
    }
  };

  async function writeBatchInternal(ops: readonly SyncedBatchWriteOp[]): Promise<SyncPushRecord[]> {
    if (ops.length === 0) {
      return [];
    }
    // Resolve deviceId BEFORE opening the IndexedDB rw transaction (no non-IDB awaits inside tx).
    const deviceId = await getDeviceId();
    const nowIso = normalizeUtcIso(now().toISOString());
    const uniqueTables = [...new Set(ops.map((op) => op.table))].map((t) => getDexieTable(db, t));

    const written = await db.transaction('rw', [...uniqueTables, db.localState], async () => {
      const results: SyncPushRecord[] = [];
      for (const op of ops) {
        const table = getDexieTable(db, op.table);
        const existing = await table.get(op.record.id);
        const candidate = {
          ...op.record,
          createdAt: normalizeUtcIso(op.record.createdAt ?? existing?.createdAt ?? nowIso),
          updatedAt: nowIso,
          deletedAt:
            op.record.deletedAt !== undefined
              ? op.record.deletedAt !== null
                ? normalizeUtcIso(op.record.deletedAt)
                : null
              : (existing?.deletedAt ?? null),
          deviceId,
          syncSeq: existing?.syncSeq ?? op.record.syncSeq ?? 0,
        };
        const validated = SYNC_ENTITY_SCHEMAS[op.table].parse(candidate);
        await table.put(validated);
        await db.localState.put(makeDirtyValue(op.table, validated.id, nowIso, nextToken()));
        results.push({ table: op.table, record: validated } as SyncPushRecord);
      }
      return results;
    });

    emitMutated();
    return written;
  }

  async function setDeletedAtBatch(
    refs: readonly SyncedRecordRef[],
    deleted: boolean,
  ): Promise<SyncPushRecord[]> {
    if (refs.length === 0) {
      return [];
    }
    const deviceId = await getDeviceId();
    const nowIso = normalizeUtcIso(now().toISOString());
    const uniqueTables = [...new Set(refs.map((r) => r.table))].map((t) => getDexieTable(db, t));

    const updated = await db.transaction('rw', [...uniqueTables, db.localState], async () => {
      const results: SyncPushRecord[] = [];
      for (const ref of refs) {
        const table = getDexieTable(db, ref.table);
        const existing = await table.get(ref.id);
        if (existing === undefined) {
          continue;
        }
        const nextRecord = {
          ...existing,
          updatedAt: nowIso,
          deletedAt: deleted ? nowIso : null,
          deviceId,
        };
        const validated = SYNC_ENTITY_SCHEMAS[ref.table].parse(nextRecord);
        await table.put(validated);
        await db.localState.put(makeDirtyValue(ref.table, validated.id, nowIso, nextToken()));
        results.push({ table: ref.table, record: validated } as SyncPushRecord);
      }
      return results;
    });

    if (updated.length > 0) {
      emitMutated();
    }
    return updated;
  }

  return {
    async putSyncedRecord<K extends SyncEntityName>(
      table: K,
      draft: SyncedRecordDraft<K>,
    ): Promise<SyncEntityMap[K]> {
      const written = await writeBatchInternal([
        { table, record: draft } as unknown as SyncedBatchWriteOp,
      ]);
      const first = written[0];
      if (first === undefined) {
        throw new Error(`Failed to persist record to ${table}.`);
      }
      return first.record as SyncEntityMap[K];
    },

    putSyncedRecordsBatch: writeBatchInternal,

    async softDeleteSyncedRecord<K extends SyncEntityName>(
      table: K,
      id: string,
    ): Promise<SyncEntityMap[K] | null> {
      const updated = await setDeletedAtBatch([{ table, id }], true);
      const first = updated[0];
      return first !== undefined ? (first.record as SyncEntityMap[K]) : null;
    },

    softDeleteSyncedRecordsBatch: (refs) => setDeletedAtBatch(refs, true),

    async restoreSyncedRecord<K extends SyncEntityName>(
      table: K,
      id: string,
    ): Promise<SyncEntityMap[K] | null> {
      const updated = await setDeletedAtBatch([{ table, id }], false);
      const first = updated[0];
      return first !== undefined ? (first.record as SyncEntityMap[K]) : null;
    },

    async markAllSyncedRecordsDirty(): Promise<number> {
      const deviceId = await getDeviceId();
      const nowIso = normalizeUtcIso(now().toISOString());
      const syncedTables = getAllSyncedTables(db);

      const count = await db.transaction('rw', [...syncedTables, db.localState], async () => {
        let total = 0;
        for (const entity of SYNC_ENTITY_ORDER) {
          const table = getDexieTable(db, entity);
          const rows = await table.toArray();
          for (const row of rows) {
            const validated = SYNC_ENTITY_SCHEMAS[entity].parse({
              ...row,
              updatedAt: nowIso,
              deviceId,
            });
            await table.put(validated);
            await db.localState.put(makeDirtyValue(entity, row.id, nowIso, nextToken()));
            total += 1;
          }
        }
        return total;
      });

      if (count > 0) {
        emitMutated();
      }
      return count;
    },

    async listDirtyEntries(opts?: { includeRejected?: boolean }): Promise<HydratedDirtyEntry[]> {
      const includeRejected = opts?.includeRejected ?? true;
      // Fast read-only check avoids opening a 14-table rw transaction when outbox is empty.
      const rawEntries = await db.localState.where('key').startsWith(DIRTY_OUTBOX_PREFIX).toArray();
      if (rawEntries.length === 0) {
        return [];
      }

      const syncedTables = getAllSyncedTables(db);
      const hydrated = await db.transaction('rw', [...syncedTables, db.localState], async () => {
        const items: HydratedDirtyEntry[] = [];
        for (const raw of rawEntries) {
          if (!isDirtyOutboxEntry(raw.value)) {
            continue;
          }
          const entry = raw.value;
          if (!includeRejected && entry.rejectedToken === entry.mutationToken) {
            continue;
          }
          const table = getDexieTable(db, entry.table);
          const record = await table.get(entry.id);
          if (record === undefined) {
            await db.localState.delete(raw.key);
            continue;
          }
          items.push({
            ...entry,
            record: { table: entry.table, record } as SyncPushRecord,
          });
        }
        return items;
      });

      // Shared parent-before-child topological sort BEFORE slicing into <=49-record chunks!
      const ordered = sortPushRecordsTopologically(
        hydrated.map((h) => ({
          table: h.table,
          record: h.record.record,
          hydrated: h,
        })),
      );

      // Append cycles too so the server/coordinator can reject them without blocking valid siblings.
      return [...ordered.sorted, ...ordered.cycles].map((item) => item.hydrated);
    },

    async countDirtyEntries(): Promise<number> {
      return db.localState.where('key').startsWith(DIRTY_OUTBOX_PREFIX).count();
    },

    async countRejectedEntries(): Promise<number> {
      const entries = await db.localState.where('key').startsWith(DIRTY_OUTBOX_PREFIX).toArray();
      let count = 0;
      for (const entry of entries) {
        if (
          isDirtyOutboxEntry(entry.value) &&
          entry.value.rejectedToken === entry.value.mutationToken
        ) {
          count += 1;
        }
      }
      return count;
    },

    async purgeExpiredLocalTombstones(
      retentionDays: number = SYNC_PURGE_RETENTION_DAYS,
    ): Promise<LocalPurgeResult> {
      if (retentionDays < SYNC_PURGE_RETENTION_DAYS) {
        throw new Error(`Retention must be at least ${String(SYNC_PURGE_RETENTION_DAYS)} days.`);
      }
      const cutoffIso = new Date(now().getTime() - retentionDays * MS_PER_DAY).toISOString();
      const syncedTables = getAllSyncedTables(db);

      return db.transaction('rw', [...syncedTables, db.localState], async () => {
        const dirtyEntries = await db.localState
          .where('key')
          .startsWith(DIRTY_OUTBOX_PREFIX)
          .toArray();
        const dirtyKeys = new Set<string>();
        for (const item of dirtyEntries) {
          if (isDirtyOutboxEntry(item.value)) {
            dirtyKeys.add(`${item.value.table}:${item.value.id}`);
          }
        }

        const rowsByTable = new Map<SyncEntityName, Array<Record<string, unknown>>>();
        for (const entity of SYNC_ENTITY_ORDER) {
          const rows = (await getDexieTable(db, entity).toArray()) as unknown as Array<
            Record<string, unknown>
          >;
          rowsByTable.set(entity, rows);
        }

        const purgedByTable: Record<string, number> = {};
        let purgedTotal = 0;

        for (const entity of SYNC_REVERSE_ENTITY_ORDER) {
          const table = getDexieTable(db, entity);
          const repeatable = entity === 'transactions' || entity === 'categories';
          const maxPasses = repeatable ? MAX_REPEAT_PURGE_PASSES : 1;
          let entityPurged = 0;

          for (let pass = 0; pass < maxPasses; pass += 1) {
            const currentRows = rowsByTable.get(entity) ?? [];
            const referencedIds = collectReferencedIds(rowsByTable, entity, (tx) => {
              const txId = tx['id'];
              const txDeletedAt = tx['deletedAt'];
              return (
                typeof txId === 'string' &&
                typeof txDeletedAt === 'string' &&
                txDeletedAt <= cutoffIso &&
                !dirtyKeys.has(`transactions:${txId}`)
              );
            });
            const toDelete: string[] = [];
            const kept: Array<Record<string, unknown>> = [];

            for (const row of currentRows) {
              const id = row['id'];
              const deletedAt = row['deletedAt'];
              if (
                typeof id === 'string' &&
                typeof deletedAt === 'string' &&
                deletedAt <= cutoffIso &&
                !dirtyKeys.has(`${entity}:${id}`) &&
                !referencedIds.has(id)
              ) {
                toDelete.push(id);
              } else {
                kept.push(row);
              }
            }

            if (toDelete.length === 0) {
              break;
            }
            await table.bulkDelete(toDelete);
            rowsByTable.set(entity, kept);
            entityPurged += toDelete.length;
          }

          if (entityPurged > 0) {
            purgedByTable[entity] = entityPurged;
            purgedTotal += entityPurged;
          }
        }

        return {
          cutoffIso,
          retentionDays,
          purgedTotal,
          purgedByTable,
        };
      });
    },

    async permanentlyDeleteLocalTombstones(
      refs: readonly SyncedRecordRef[],
    ): Promise<LocalPermanentDeleteResult> {
      if (refs.length === 0) {
        return {
          purgedTotal: 0,
          purgedByTable: {},
          purgedRefs: [],
          capturedTombstones: [],
        };
      }

      const requestedByTable = new Map<SyncEntityName, Set<string>>();
      for (const ref of refs) {
        let set = requestedByTable.get(ref.table);
        if (set === undefined) {
          set = new Set<string>();
          requestedByTable.set(ref.table, set);
        }
        set.add(ref.id);
      }
      const requestedTxIds = requestedByTable.get('transactions') ?? new Set<string>();
      const syncedTables = getAllSyncedTables(db);

      const result = await db.transaction('rw', [...syncedTables, db.localState], async () => {
        const dirtyEntries = await db.localState
          .where('key')
          .startsWith(DIRTY_OUTBOX_PREFIX)
          .toArray();
        const dirtyKeySet = new Set<string>();
        for (const item of dirtyEntries) {
          if (isDirtyOutboxEntry(item.value)) {
            dirtyKeySet.add(`${item.value.table}:${item.value.id}`);
          }
        }

        const rowsByTable = new Map<SyncEntityName, Array<Record<string, unknown>>>();
        for (const entity of SYNC_ENTITY_ORDER) {
          const rows = (await getDexieTable(db, entity).toArray()) as unknown as Array<
            Record<string, unknown>
          >;
          rowsByTable.set(entity, rows);
        }

        const purgedByTable: Record<string, number> = {};
        const purgedRefs: SyncedRecordRef[] = [];
        const capturedTombstones: SyncPushRecord[] = [];
        const dirtyKeysToDelete: string[] = [];
        let purgedTotal = 0;

        for (const entity of SYNC_REVERSE_ENTITY_ORDER) {
          const requestedIds = requestedByTable.get(entity);
          if (requestedIds === undefined || requestedIds.size === 0) {
            continue;
          }
          const table = getDexieTable(db, entity);
          const repeatable = entity === 'transactions' || entity === 'categories';
          const maxPasses = repeatable ? MAX_REPEAT_PURGE_PASSES : 1;
          let entityPurged = 0;

          for (let pass = 0; pass < maxPasses; pass += 1) {
            const currentRows = rowsByTable.get(entity) ?? [];
            const referencedIds = collectReferencedIds(rowsByTable, entity, (tx) => {
              const txId = tx['id'];
              const txDeletedAt = tx['deletedAt'];
              return (
                typeof txId === 'string' &&
                typeof txDeletedAt === 'string' &&
                requestedTxIds.has(txId)
              );
            });

            const toDelete: string[] = [];
            const kept: Array<Record<string, unknown>> = [];

            for (const row of currentRows) {
              const id = row['id'];
              const deletedAt = row['deletedAt'];
              if (
                typeof id === 'string' &&
                typeof deletedAt === 'string' &&
                requestedIds.has(id) &&
                !referencedIds.has(id)
              ) {
                toDelete.push(id);
                purgedRefs.push({ table: entity, id });
                const dirtyKey = `${entity}:${id}`;
                const syncSeqVal = row['syncSeq'];
                const wasDirty = dirtyKeySet.has(dirtyKey);
                if (wasDirty) {
                  dirtyKeysToDelete.push(makeDirtyKey(entity, id));
                }
                if (wasDirty || (typeof syncSeqVal === 'number' && syncSeqVal > 0)) {
                  const validated = SYNC_ENTITY_SCHEMAS[entity].safeParse(row);
                  if (validated.success) {
                    capturedTombstones.push({
                      table: entity,
                      record: validated.data,
                    } as SyncPushRecord);
                  }
                }
              } else {
                kept.push(row);
              }
            }

            if (toDelete.length === 0) {
              break;
            }
            await table.bulkDelete(toDelete);
            rowsByTable.set(entity, kept);
            entityPurged += toDelete.length;
          }

          if (entityPurged > 0) {
            purgedByTable[entity] = entityPurged;
            purgedTotal += entityPurged;
          }
        }

        if (dirtyKeysToDelete.length > 0) {
          await db.localState.bulkDelete(dirtyKeysToDelete);
        }

        return {
          purgedTotal,
          purgedByTable,
          purgedRefs,
          capturedTombstones,
        };
      });

      if (result.purgedTotal > 0) {
        emitMutated();
      }
      return result;
    },

    async mergeSyncedSnapshot(rawSnapshot: SyncedSnapshotV1): Promise<SyncMergeSnapshotResult> {
      const parsed = syncedSnapshotV1Schema.safeParse(rawSnapshot);
      if (!parsed.success) {
        throw new BackupError(
          'INVALID_PAYLOAD',
          'Backup data failed validation. No local data was changed.',
        );
      }
      const snapshot = parsed.data;
      validateSnapshotIntegrity(snapshot);

      const orderedInput: Array<{ table: SyncEntityName; record: SyncEntityMap[SyncEntityName] }> =
        [];
      for (const entity of SYNC_ENTITY_ORDER) {
        for (const record of snapshot[entity]) {
          orderedInput.push({ table: entity, record });
        }
      }
      const topo = sortPushRecordsTopologically(orderedInput);
      if (topo.cycles.length > 0) {
        throw new BackupError(
          'INVALID_PAYLOAD',
          'Backup contains a circular parent link and cannot be merged safely.',
        );
      }

      const nowIso = normalizeUtcIso(now().toISOString());
      const byTable = {} as Record<SyncEntityName, SyncTableMergeStats>;
      for (const entity of SYNC_ENTITY_ORDER) {
        byTable[entity] = { inserted: 0, updated: 0, skipped: 0, conflictsResolved: 0 };
      }

      const importedRefKeys = new Set<string>();
      const syncedTables = getAllSyncedTables(db);
      let insertedCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;
      let conflictResolvedCount = 0;

      // Helper for nested unique maps (avoids delimiter collision on `\u0000` composite keys).
      const makeUniqueLookup = () => {
        const single = new Map<string, SyncEntityMap[SyncEntityName]>();
        const pair = new Map<string, Map<string, SyncEntityMap[SyncEntityName]>>();
        const getKey = (
          table: SyncEntityName,
          row: object,
        ): { k1: string; k2: string | null } | null => {
          const rec = row as Record<string, unknown>;
          if (table === 'monthlyGoals' && typeof rec['monthKey'] === 'string') {
            return { k1: rec['monthKey'], k2: null };
          }
          if (
            table === 'recurringOccurrences' &&
            typeof rec['ruleId'] === 'string' &&
            typeof rec['cycleKey'] === 'string'
          ) {
            return { k1: rec['ruleId'], k2: rec['cycleKey'] };
          }
          if (
            table === 'transactions' &&
            typeof rec['recurringRuleId'] === 'string' &&
            typeof rec['recurringCycleKey'] === 'string'
          ) {
            return { k1: rec['recurringRuleId'], k2: rec['recurringCycleKey'] };
          }
          return null;
        };
        return {
          get(table: SyncEntityName, row: object) {
            const key = getKey(table, row);
            if (key === null) return undefined;
            if (key.k2 === null) return single.get(key.k1);
            return pair.get(key.k1)?.get(key.k2);
          },
          set(table: SyncEntityName, row: SyncEntityMap[SyncEntityName]) {
            const key = getKey(table, row);
            if (key === null) return;
            if (key.k2 === null) {
              single.set(key.k1, row);
              return;
            }
            let inner = pair.get(key.k1);
            if (inner === undefined) {
              inner = new Map<string, SyncEntityMap[SyncEntityName]>();
              pair.set(key.k1, inner);
            }
            inner.set(key.k2, row);
          },
          delete(table: SyncEntityName, row: object) {
            const key = getKey(table, row);
            if (key === null) return;
            if (key.k2 === null) {
              single.delete(key.k1);
              return;
            }
            const inner = pair.get(key.k1);
            if (inner !== undefined) {
              inner.delete(key.k2);
              if (inner.size === 0) pair.delete(key.k1);
            }
          },
        };
      };

      try {
        await db.transaction('rw', [...syncedTables, db.localState], async () => {
          const existingByTable = new Map<
            SyncEntityName,
            Map<string, SyncEntityMap[SyncEntityName]>
          >();
          const uniqueByTable = new Map<SyncEntityName, ReturnType<typeof makeUniqueLookup>>();
          const categoryChildrenCount = new Map<string, number>();

          for (const entity of SYNC_ENTITY_ORDER) {
            const rows = await getDexieTable(db, entity).toArray();
            const idMap = new Map<string, SyncEntityMap[SyncEntityName]>();
            const uniqueMap = makeUniqueLookup();
            for (const row of rows) {
              idMap.set(row.id, row);
              uniqueMap.set(entity, row);
              if (entity === 'categories' && 'parentId' in row && row.parentId !== null) {
                categoryChildrenCount.set(
                  row.parentId,
                  (categoryChildrenCount.get(row.parentId) ?? 0) + 1,
                );
              }
            }
            existingByTable.set(entity, idMap);
            uniqueByTable.set(entity, uniqueMap);
          }

          for (const item of topo.sorted) {
            const entity = item.table;
            const incoming = item.record;
            const table = getDexieTable(db, entity);
            const idMap = existingByTable.get(entity);
            const uniqueMap = uniqueByTable.get(entity);
            const stats = byTable[entity];
            if (!idMap || !uniqueMap) {
              continue;
            }

            // Block reparenting an existing local root category that already has children (C12).
            if (
              entity === 'categories' &&
              'parentId' in incoming &&
              incoming.parentId !== null &&
              (categoryChildrenCount.get(incoming.id) ?? 0) > 0
            ) {
              throw new BackupError(
                'INVALID_PAYLOAD',
                'Merging this backup would turn a parent category with existing sub-categories into a 3rd level. No local data was changed.',
              );
            }

            const existingById = idMap.get(incoming.id);
            const existingByUnique = uniqueMap.get(entity, incoming);

            if (existingById !== undefined) {
              if (compareLww(incoming, existingById) <= 0) {
                stats.skipped += 1;
                skippedCount += 1;
                continue;
              }
              // Update in-place if claiming a unique key owned by another local row.
              if (existingByUnique !== undefined && existingByUnique.id !== incoming.id) {
                if (compareLww(incoming, existingByUnique) <= 0) {
                  stats.skipped += 1;
                  skippedCount += 1;
                  continue;
                }
                uniqueMap.delete(entity, existingById);
                uniqueMap.delete(entity, existingByUnique);
                const mergedInPlace = {
                  ...incoming,
                  id: existingByUnique.id,
                  syncSeq: existingByUnique.syncSeq,
                };
                await table.put(mergedInPlace);
                await db.localState.put(
                  makeDirtyValue(entity, mergedInPlace.id, nowIso, nextToken()),
                );
                idMap.set(mergedInPlace.id, mergedInPlace);
                uniqueMap.set(entity, mergedInPlace);
                importedRefKeys.add(`${entity}:${mergedInPlace.id}`);
                stats.conflictsResolved += 1;
                conflictResolvedCount += 1;
                continue;
              }

              uniqueMap.delete(entity, existingById);
              const nextRow = { ...incoming, syncSeq: existingById.syncSeq };
              await table.put(nextRow);
              await db.localState.put(makeDirtyValue(entity, nextRow.id, nowIso, nextToken()));
              idMap.set(nextRow.id, nextRow);
              uniqueMap.set(entity, nextRow);
              if (entity === 'categories' && 'parentId' in nextRow && 'parentId' in existingById) {
                if (existingById.parentId !== nextRow.parentId) {
                  if (existingById.parentId !== null) {
                    categoryChildrenCount.set(
                      existingById.parentId,
                      Math.max(0, (categoryChildrenCount.get(existingById.parentId) ?? 1) - 1),
                    );
                  }
                  if (nextRow.parentId !== null) {
                    categoryChildrenCount.set(
                      nextRow.parentId,
                      (categoryChildrenCount.get(nextRow.parentId) ?? 0) + 1,
                    );
                  }
                }
              }
              importedRefKeys.add(`${entity}:${nextRow.id}`);
              stats.updated += 1;
              updatedCount += 1;
              continue;
            }

            if (existingByUnique !== undefined) {
              if (compareLww(incoming, existingByUnique) <= 0) {
                stats.skipped += 1;
                skippedCount += 1;
                continue;
              }
              // C6: Update winning unique-key row IN-PLACE under the existing local UUID
              // so D1 accepts the LWW push cleanly instead of emitting `unique_conflict`!
              const updatedInPlace = {
                ...incoming,
                id: existingByUnique.id,
                syncSeq: existingByUnique.syncSeq,
              };
              await table.put(updatedInPlace);
              await db.localState.put(
                makeDirtyValue(entity, updatedInPlace.id, nowIso, nextToken()),
              );
              idMap.set(updatedInPlace.id, updatedInPlace);
              uniqueMap.set(entity, updatedInPlace);
              importedRefKeys.add(`${entity}:${updatedInPlace.id}`);
              stats.conflictsResolved += 1;
              conflictResolvedCount += 1;
              continue;
            }

            const insertedRow = { ...incoming, syncSeq: 0 };
            await table.put(insertedRow);
            await db.localState.put(makeDirtyValue(entity, insertedRow.id, nowIso, nextToken()));
            idMap.set(insertedRow.id, insertedRow);
            uniqueMap.set(entity, insertedRow);
            if (
              entity === 'categories' &&
              'parentId' in insertedRow &&
              insertedRow.parentId !== null
            ) {
              categoryChildrenCount.set(
                insertedRow.parentId,
                (categoryChildrenCount.get(insertedRow.parentId) ?? 0) + 1,
              );
            }
            importedRefKeys.add(`${entity}:${insertedRow.id}`);
            stats.inserted += 1;
            insertedCount += 1;
          }

          await stripRefsFromPendingCloudPurgeQueue(db, importedRefKeys, nowIso);
        });
      } catch (err) {
        if (err instanceof BackupError) {
          throw err;
        }
        throw new BackupError(
          'INVALID_PAYLOAD',
          err instanceof Error
            ? `Merge failed safely with no local changes: ${err.message}`
            : 'Merge failed safely with no local changes.',
        );
      }

      if (insertedCount > 0 || updatedCount > 0 || conflictResolvedCount > 0) {
        emitMutated();
      }

      return {
        insertedCount,
        updatedCount,
        skippedCount,
        conflictResolvedCount,
        totalProcessed: topo.sorted.length,
        byTable,
      };
    },

    async replaceSyncedSnapshot(rawSnapshot: SyncedSnapshotV1): Promise<SyncReplaceSnapshotResult> {
      const parsed = syncedSnapshotV1Schema.safeParse(rawSnapshot);
      if (!parsed.success) {
        throw new BackupError(
          'INVALID_PAYLOAD',
          'Backup data failed validation. No local data was changed.',
        );
      }
      const snapshot = parsed.data;
      validateSnapshotIntegrity(snapshot);

      const orderedInput: Array<{ table: SyncEntityName; record: SyncEntityMap[SyncEntityName] }> =
        [];
      for (const entity of SYNC_ENTITY_ORDER) {
        for (const record of snapshot[entity]) {
          orderedInput.push({ table: entity, record });
        }
      }
      const topo = sortPushRecordsTopologically(orderedInput);
      if (topo.cycles.length > 0) {
        throw new BackupError(
          'INVALID_PAYLOAD',
          'Backup contains a circular parent link. No local data was changed.',
        );
      }

      const deviceId = await getDeviceId();
      const nowIso = normalizeUtcIso(now().toISOString());
      const byTable = {} as Record<SyncEntityName, number>;
      let replacedTotal = 0;
      const importedRefKeys = new Set<string>();
      const syncedTables = getAllSyncedTables(db);

      try {
        await db.transaction('rw', [...syncedTables, db.localState], async () => {
          const staleDirtyKeys = await db.localState
            .where('key')
            .startsWith(DIRTY_OUTBOX_PREFIX)
            .primaryKeys();
          if (staleDirtyKeys.length > 0) {
            await db.localState.bulkDelete(staleDirtyKeys);
          }

          for (const entity of SYNC_ENTITY_ORDER) {
            await getDexieTable(db, entity).clear();
          }

          for (const entity of SYNC_ENTITY_ORDER) {
            const rows = snapshot[entity];
            byTable[entity] = rows.length;
            if (rows.length === 0) {
              continue;
            }
            const table = getDexieTable(db, entity);
            const stampedRows: Array<SyncEntityMap[SyncEntityName]> = [];
            const dirtyEntries: Array<{ key: string; value: DirtyOutboxEntry; updatedAt: string }> =
              [];

            for (const row of rows) {
              const stamped = {
                ...row,
                updatedAt: nowIso,
                deviceId,
                syncSeq: 0,
              };
              stampedRows.push(stamped);
              dirtyEntries.push(makeDirtyValue(entity, stamped.id, nowIso, nextToken()));
              importedRefKeys.add(`${entity}:${stamped.id}`);
            }

            await table.bulkAdd(stampedRows);
            await db.localState.bulkPut(dirtyEntries);
            replacedTotal += stampedRows.length;
          }

          await stripRefsFromPendingCloudPurgeQueue(db, importedRefKeys, nowIso);
        });
      } catch (err) {
        if (err instanceof BackupError) {
          throw err;
        }
        throw new BackupError(
          'INVALID_PAYLOAD',
          err instanceof Error
            ? `Backup restore failed atomically with no local changes: ${err.message}`
            : 'Backup restore failed atomically with no local changes.',
        );
      }

      // C9: Always notify coordinator even when replacing with an empty backup (stale dirty keys changed).
      emitMutated();

      return {
        replacedTotal,
        dirtyMarkedCount: replacedTotal,
        byTable,
      };
    },

    async readBootstrapState(): Promise<LocalBootstrapState> {
      const [completedEntry, seqEntry, atEntry] = await db.localState.bulkGet([
        LOCAL_STATE_KEYS.bootstrapCompleted,
        LOCAL_STATE_KEYS.lastSyncedSeq,
        LOCAL_STATE_KEYS.lastSyncedAt,
      ]);
      const completed = completedEntry?.value === true;
      const lastSyncedSeq =
        typeof seqEntry?.value === 'number' &&
        Number.isInteger(seqEntry.value) &&
        seqEntry.value >= 0
          ? seqEntry.value
          : 0;
      const lastSyncedAt = typeof atEntry?.value === 'string' ? atEntry.value : null;
      return { completed, lastSyncedSeq, lastSyncedAt };
    },

    notifyExternalMutation(): void {
      emitMutated();
    },

    subscribeToOutboxMutations(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Default browser singleton outbox API (canonical gateway for Phases 5–12)
// ---------------------------------------------------------------------------

let defaultOutboxSingleton: SyncOutbox | null = null;

export function getDefaultSyncOutbox(): SyncOutbox {
  if (defaultOutboxSingleton === null) {
    defaultOutboxSingleton = createSyncOutbox(getAppDb());
  }
  return defaultOutboxSingleton;
}

export function putSyncedRecord<K extends SyncEntityName>(
  table: K,
  draft: SyncedRecordDraft<K>,
): Promise<SyncEntityMap[K]> {
  return getDefaultSyncOutbox().putSyncedRecord(table, draft);
}

export function putSyncedRecordsBatch(
  ops: readonly SyncedBatchWriteOp[],
): Promise<SyncPushRecord[]> {
  return getDefaultSyncOutbox().putSyncedRecordsBatch(ops);
}

export function softDeleteSyncedRecord<K extends SyncEntityName>(
  table: K,
  id: string,
): Promise<SyncEntityMap[K] | null> {
  return getDefaultSyncOutbox().softDeleteSyncedRecord(table, id);
}

export function softDeleteSyncedRecordsBatch(
  refs: readonly SyncedRecordRef[],
): Promise<SyncPushRecord[]> {
  return getDefaultSyncOutbox().softDeleteSyncedRecordsBatch(refs);
}

export function restoreSyncedRecord<K extends SyncEntityName>(
  table: K,
  id: string,
): Promise<SyncEntityMap[K] | null> {
  return getDefaultSyncOutbox().restoreSyncedRecord(table, id);
}

export function markAllSyncedRecordsDirty(): Promise<number> {
  return getDefaultSyncOutbox().markAllSyncedRecordsDirty();
}

export function purgeExpiredLocalTombstones(retentionDays?: number): Promise<LocalPurgeResult> {
  return getDefaultSyncOutbox().purgeExpiredLocalTombstones(retentionDays);
}

export function permanentlyDeleteLocalTombstones(
  refs: readonly SyncedRecordRef[],
): Promise<LocalPermanentDeleteResult> {
  return getDefaultSyncOutbox().permanentlyDeleteLocalTombstones(refs);
}

export function mergeSyncedSnapshot(snapshot: SyncedSnapshotV1): Promise<SyncMergeSnapshotResult> {
  return getDefaultSyncOutbox().mergeSyncedSnapshot(snapshot);
}

export function replaceSyncedSnapshot(
  snapshot: SyncedSnapshotV1,
): Promise<SyncReplaceSnapshotResult> {
  return getDefaultSyncOutbox().replaceSyncedSnapshot(snapshot);
}

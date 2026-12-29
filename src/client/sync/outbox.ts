import type { Table } from 'dexie';
import { SYNC_ENTITY_ORDER, type SyncEntityName } from '../../shared/constants';
import {
  SYNC_ENTITY_SCHEMAS,
  SYNC_PURGE_RETENTION_DAYS,
  SYNC_REVERSE_ENTITY_ORDER,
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
  cutoffIso: string,
  dirtyKeys: ReadonlySet<string>,
): Set<string> {
  const refs = new Set<string>();
  const addRef = (val: unknown) => {
    if (typeof val === 'string') {
      refs.add(val);
    }
  };

  if (targetTable === 'debtEntries') {
    // Mirror server purge.ts: break the mutual debt_entries <-> debt_movement transactions
    // cycle by ignoring transactions that are themselves clean and expired (<= cutoffIso).
    for (const tx of rowsByTable.get('transactions') ?? []) {
      const txId = tx['id'];
      const txDeletedAt = tx['deletedAt'];
      const isCleanExpired =
        typeof txId === 'string' &&
        typeof txDeletedAt === 'string' &&
        txDeletedAt <= cutoffIso &&
        !dirtyKeys.has(`transactions:${txId}`);
      if (!isCleanExpired) {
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
  readBootstrapState: () => Promise<LocalBootstrapState>;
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
            const referencedIds = collectReferencedIds(rowsByTable, entity, cutoffIso, dirtyKeys);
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

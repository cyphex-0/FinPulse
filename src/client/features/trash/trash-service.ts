import { z } from 'zod';
import type { AccountingSnapshot } from '../../../shared/accounting/types';
import { compareAscii } from '../../../shared/accounting/normalize';
import type { SyncEntityName } from '../../../shared/constants';
import { sumPaisa } from '../../../shared/money';
import type {
  Category,
  Contact,
  DebtEntry,
  QuickTemplate,
  Transaction,
  TransactionSplit,
  Wallet,
} from '../../../shared/schema';
import {
  SYNC_BATCH_MAX_RECORDS_PER_CHUNK,
  SYNC_MAX_PURGE_ITEMS,
  SYNC_PURGE_RETENTION_DAYS,
  SYNC_REVERSE_ENTITY_ORDER,
  sortPushRecordsTopologically,
  type SyncPushRecord,
} from '../../../shared/sync';
import type { FinPulseDatabase } from '../../db';
import { LOCAL_STATE_KEYS, readLocalState, writeLocalState } from '../../storage/local-state';
import {
  enqueuePendingCloudPurgeItems,
  readPendingCloudPurgeQueue,
  stripRefsFromPendingCloudPurgeQueue,
  type PendingCloudPurgeItem,
} from '../../storage/pending-purge-queue';
import type { SyncApiClient } from '../../sync/api-types';
import type { SyncOutbox, SyncedRecordRef } from '../../sync/outbox';
import type { UndoDeletePayload } from '../transactions/transaction-hooks';
import { restoreDeletedTransaction } from '../transactions/transaction-service';

export const TRASH_RETENTION_DAYS = SYNC_PURGE_RETENTION_DAYS;
export const AUTO_PURGE_COOLDOWN_MS = 12 * 60 * 60 * 1000; // 12 hours
const MS_PER_DAY = 86_400_000;

export interface TrashTransactionGroup {
  primary: Transaction;
  /** Restorable linked fees deleted alongside this transfer (same `deletedAt`). */
  linkedFees: Transaction[];
  /** Restorable splits deleted alongside the header (keeps split sum invariant valid). */
  splits: TransactionSplit[];
  /** Any additional deleted splits tied to this transaction (cleaned up on permanent delete). */
  allDeletedSplits: TransactionSplit[];
  linkedDebtEntry: DebtEntry | null;
  wallet: Wallet | undefined;
  targetWallet: Wallet | undefined;
  subCategory: Category | undefined;
  contact: Contact | undefined;
  daysRemaining: number;
  deletedAt: string;
}

export interface TrashOtherItem {
  table: SyncEntityName;
  id: string;
  entityLabel: string;
  label: string;
  deletedAt: string;
  daysRemaining: number;
}

export interface TrashListing {
  transactions: TrashTransactionGroup[];
  otherItems: TrashOtherItem[];
  totalCount: number;
}

export interface PermanentDeleteResult {
  localPurgedTotal: number;
  cloudPurgedTotal: number;
  queuedForCloud: number;
  cloudError: string | null;
}

export interface AutoPurgeSweepResult {
  skippedByThrottle: boolean;
  localPurgedTotal: number;
  cloudPurgedTotal: number;
  pendingCloudFlushed: number;
  pendingCloudRemaining: number;
  ranAtIso: string | null;
  cloudError: string | null;
}

export function computeTrashDaysRemaining(deletedAtIso: string, nowMs: number): number {
  const deletedMs = Date.parse(deletedAtIso);
  if (Number.isNaN(deletedMs)) {
    return 0;
  }
  const elapsedDays = Math.floor(Math.max(0, nowMs - deletedMs) / MS_PER_DAY);
  return Math.max(0, Math.min(TRASH_RETENTION_DAYS, TRASH_RETENTION_DAYS - elapsedDays));
}

function collectOtherDeletedItems(
  snapshot: AccountingSnapshot,
  nowMs: number,
  quickTemplates: readonly QuickTemplate[] = [],
): TrashOtherItem[] {
  const contactById = new Map(snapshot.contacts.map((c) => [c.id, c]));
  const items: TrashOtherItem[] = [];
  const push = (
    table: SyncEntityName,
    id: string,
    entityLabel: string,
    label: string,
    deletedAt: string | null,
  ) => {
    if (deletedAt === null) {
      return;
    }
    items.push({
      table,
      id,
      entityLabel,
      label,
      deletedAt,
      daysRemaining: computeTrashDaysRemaining(deletedAt, nowMs),
    });
  };

  for (const d of snapshot.debtEntries) {
    // Include standalone deleted debt entries (e.g. `old_existing_due` with no wallet tx).
    if (d.linkedTransactionId === null && d.deletedAt !== null) {
      const contactName = contactById.get(d.contactId)?.name;
      push(
        'debtEntries',
        d.id,
        'Debt Entry (No Wallet)',
        contactName ? `${contactName}${d.note ? ` · ${d.note}` : ''}` : (d.note ?? 'Debt entry'),
        d.deletedAt,
      );
    }
  }
  for (const t of quickTemplates) {
    push('quickTemplates', t.id, 'Quick Template', t.title, t.deletedAt);
  }
  for (const g of snapshot.savingsGoals) {
    push('savingsGoals', g.id, 'Savings Goal', g.name, g.deletedAt);
  }
  for (const r of snapshot.recurringRules) {
    push('recurringRules', r.id, 'Recurring Bill', r.title, r.deletedAt);
  }
  for (const s of snapshot.tuitionStudents) {
    push('tuitionStudents', s.id, 'Tuition Student', s.name, s.deletedAt);
  }
  for (const c of snapshot.contacts) {
    push('contacts', c.id, 'Contact', c.name, c.deletedAt);
  }
  for (const w of snapshot.wallets) {
    push('wallets', w.id, 'Wallet', w.name, w.deletedAt);
  }
  for (const cat of snapshot.categories) {
    push(
      'categories',
      cat.id,
      cat.parentId === null ? 'Parent Category' : 'Sub-Category',
      cat.name,
      cat.deletedAt,
    );
  }

  items.sort((a, b) => compareAscii(b.deletedAt, a.deletedAt) || compareAscii(a.id, b.id));
  return items;
}

/**
 * Groups soft-deleted transactions with linked transfer fees deleted in the SAME batch
 * (C7: prevents resurrecting an older removed fee), split lines deleted alongside the
 * header (`validateSplitGroup`), and linked deleted debt entries, plus other deleted items.
 */
export function groupTrashEntries(
  snapshot: AccountingSnapshot,
  nowMs: number,
  quickTemplates: readonly QuickTemplate[] = [],
): TrashListing {
  const walletById = new Map(snapshot.wallets.map((w) => [w.id, w]));
  const categoryById = new Map(snapshot.categories.map((c) => [c.id, c]));
  const contactById = new Map(snapshot.contacts.map((c) => [c.id, c]));
  const debtById = new Map(snapshot.debtEntries.map((d) => [d.id, d]));

  const deletedTxById = new Map<string, Transaction>();
  for (const tx of snapshot.transactions) {
    if (tx.deletedAt !== null) {
      deletedTxById.set(tx.id, tx);
    }
  }

  const sameBatchFeesByParentId = new Map<string, Transaction[]>();
  const groupedFeeIds = new Set<string>();
  for (const tx of deletedTxById.values()) {
    if (tx.linkedParentTransactionId === null) {
      continue;
    }
    const parent = deletedTxById.get(tx.linkedParentTransactionId);
    // C7: Only group fees whose `deletedAt` matches the parent transfer's `deletedAt`.
    // Fees previously removed during EditTransferDrawer stay separate standalone rows!
    if (parent !== undefined && parent.deletedAt === tx.deletedAt) {
      groupedFeeIds.add(tx.id);
      const list = sameBatchFeesByParentId.get(parent.id);
      if (list !== undefined) {
        list.push(tx);
      } else {
        sameBatchFeesByParentId.set(parent.id, [tx]);
      }
    }
  }

  const deletedSplitsByTxId = new Map<string, TransactionSplit[]>();
  for (const sp of snapshot.transactionSplits) {
    if (sp.deletedAt === null) {
      continue;
    }
    const list = deletedSplitsByTxId.get(sp.transactionId);
    if (list !== undefined) {
      list.push(sp);
    } else {
      deletedSplitsByTxId.set(sp.transactionId, [sp]);
    }
  }

  const groups: TrashTransactionGroup[] = [];
  for (const tx of deletedTxById.values()) {
    const deletedAt = tx.deletedAt;
    if (deletedAt === null || groupedFeeIds.has(tx.id)) {
      continue;
    }

    const linkedFees = (sameBatchFeesByParentId.get(tx.id) ?? []).sort((a, b) =>
      compareAscii(a.id, b.id),
    );
    const allDeletedSplits = (deletedSplitsByTxId.get(tx.id) ?? []).sort((a, b) =>
      compareAscii(a.id, b.id),
    );
    let splits: TransactionSplit[] = [];
    if (tx.isSplit && allDeletedSplits.length > 0) {
      const exactBatch = allDeletedSplits.filter((s) => s.deletedAt === deletedAt);
      if (
        exactBatch.length >= 2 &&
        sumPaisa(exactBatch.map((s) => s.amountPaisa)) === tx.totalAmountPaisa
      ) {
        splits = exactBatch;
      } else if (
        allDeletedSplits.length >= 2 &&
        sumPaisa(allDeletedSplits.map((s) => s.amountPaisa)) === tx.totalAmountPaisa
      ) {
        splits = allDeletedSplits;
      } else {
        splits = exactBatch;
      }
    }

    const rawDebt = tx.sourceDebtEntryId !== null ? debtById.get(tx.sourceDebtEntryId) : undefined;
    const linkedDebtEntry = rawDebt !== undefined && rawDebt.deletedAt !== null ? rawDebt : null;
    const contact =
      linkedDebtEntry !== null ? contactById.get(linkedDebtEntry.contactId) : undefined;

    groups.push({
      primary: tx,
      linkedFees,
      splits,
      allDeletedSplits,
      linkedDebtEntry,
      wallet: walletById.get(tx.walletId),
      targetWallet: tx.targetWalletId !== null ? walletById.get(tx.targetWalletId) : undefined,
      subCategory: tx.subCategoryId !== null ? categoryById.get(tx.subCategoryId) : undefined,
      contact,
      daysRemaining: computeTrashDaysRemaining(deletedAt, nowMs),
      deletedAt,
    });
  }

  groups.sort(
    (a, b) => compareAscii(b.deletedAt, a.deletedAt) || compareAscii(a.primary.id, b.primary.id),
  );
  const otherItems = collectOtherDeletedItems(snapshot, nowMs, quickTemplates);

  return {
    transactions: groups,
    otherItems,
    totalCount: groups.length + otherItems.length,
  };
}

export function getPermanentDeleteRefsForGroup(group: TrashTransactionGroup): SyncedRecordRef[] {
  const refs: SyncedRecordRef[] = [];
  if (group.linkedDebtEntry !== null) {
    refs.push({ table: 'debtEntries', id: group.linkedDebtEntry.id });
  }
  for (const sp of group.allDeletedSplits) {
    refs.push({ table: 'transactionSplits', id: sp.id });
  }
  for (const fee of group.linkedFees) {
    refs.push({ table: 'transactions', id: fee.id });
  }
  refs.push({ table: 'transactions', id: group.primary.id });
  return refs;
}

export async function restoreTrashGroup(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  group: TrashTransactionGroup,
): Promise<string[]> {
  const refs: SyncedRecordRef[] = [];
  if (group.linkedDebtEntry !== null) {
    refs.push({ table: 'debtEntries', id: group.linkedDebtEntry.id });
  }
  for (const sp of group.splits) {
    refs.push({ table: 'transactionSplits', id: sp.id });
  }
  refs.push({ table: 'transactions', id: group.primary.id });
  for (const fee of group.linkedFees) {
    refs.push({ table: 'transactions', id: fee.id });
  }

  const payload: UndoDeletePayload = {
    transactionId: group.primary.id,
    kind: group.primary.kind,
    label: 'Restored from Trash',
    restorableRefs: refs,
    linkedFeeIds: group.linkedFees.map((f) => f.id),
    hadTuitionLink: group.primary.tuitionStudentId,
    hadRecurringRuleId: group.primary.recurringRuleId,
    hadDebtEntryId: group.primary.sourceDebtEntryId,
  };

  const restoredIds = await restoreDeletedTransaction(outbox, db, payload);
  if (restoredIds.length > 0) {
    await stripRefsFromPendingCloudPurgeQueue(db, new Set(refs.map((r) => `${r.table}:${r.id}`)));
  }
  return restoredIds;
}

export async function restoreOtherTrashItem(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  item: Pick<TrashOtherItem, 'table' | 'id'>,
): Promise<void> {
  if (item.table === 'categories') {
    const cat = await db.categories.get(item.id);
    if (cat === undefined) {
      return;
    }
    if (cat.parentId !== null) {
      const parent = await db.categories.get(cat.parentId);
      if (parent === undefined || parent.deletedAt !== null) {
        throw new Error('Restore the parent category first before restoring this sub-category.');
      }
    }
  }
  await outbox.restoreSyncedRecord(item.table, item.id);
  await stripRefsFromPendingCloudPurgeQueue(db, new Set([`${item.table}:${item.id}`]));
}

function orderPurgeItemsChildBeforeParent(
  items: readonly PendingCloudPurgeItem[],
): PendingCloudPurgeItem[] {
  const rank = new Map<SyncEntityName, number>();
  SYNC_REVERSE_ENTITY_ORDER.forEach((entity, idx) => {
    rank.set(entity, idx);
  });
  return [...items].sort((a, b) => {
    const ra = rank.get(a.table) ?? 99;
    const rb = rank.get(b.table) ?? 99;
    if (ra !== rb) {
      return ra - rb;
    }
    return compareAscii(a.id, b.id);
  });
}

/**
 * Splits ordered purge items into <= `SYNC_MAX_PURGE_ITEMS` chunks while keeping any
 * `debtEntries` row paired with its linked `transactions` row (and linked transfer fee
 * children paired with their parent transfer where tombstone info is available).
 */
function buildFkSafePurgeChunks(
  orderedItems: readonly PendingCloudPurgeItem[],
): PendingCloudPurgeItem[][] {
  if (orderedItems.length <= SYNC_MAX_PURGE_ITEMS) {
    return orderedItems.length > 0 ? [[...orderedItems]] : [];
  }
  const byKey = new Map<string, PendingCloudPurgeItem>();
  for (const item of orderedItems) {
    byKey.set(`${item.table}:${item.id}`, item);
  }
  const visited = new Set<string>();
  const chunks: PendingCloudPurgeItem[][] = [];
  let current: PendingCloudPurgeItem[] = [];

  for (const item of orderedItems) {
    const key = `${item.table}:${item.id}`;
    if (visited.has(key)) {
      continue;
    }
    const group: PendingCloudPurgeItem[] = [item];
    visited.add(key);

    if (item.table === 'debtEntries' && item.tombstone?.table === 'debtEntries') {
      const linkedTxId = item.tombstone.record.linkedTransactionId;
      if (linkedTxId !== null) {
        const txKey = `transactions:${linkedTxId}`;
        const txItem = byKey.get(txKey);
        if (txItem !== undefined && !visited.has(txKey)) {
          visited.add(txKey);
          group.push(txItem);
        }
      }
    }

    if (current.length > 0 && current.length + group.length > SYNC_MAX_PURGE_ITEMS) {
      chunks.push(current);
      current = [];
    }
    current.push(...group);
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

async function flushPurgeBatchOnline(
  api: SyncApiClient,
  items: readonly PendingCloudPurgeItem[],
): Promise<{ flushedKeys: Set<string>; cloudPurgedTotal: number; error: string | null }> {
  if (items.length === 0) {
    return { flushedKeys: new Set(), cloudPurgedTotal: 0, error: null };
  }

  const flushedKeys = new Set<string>();
  const blockedKeys = new Set<string>();
  const pushErrors: string[] = [];

  try {
    // 1. Push any unpushed/dirty tombstones FIRST and inspect per-record outcomes (C1)!
    const tombstones = items
      .map((item) => item.tombstone)
      .filter((t): t is SyncPushRecord => t !== undefined);
    if (tombstones.length > 0) {
      const ordered = sortPushRecordsTopologically(tombstones);
      const toPush = [...ordered.sorted, ...ordered.cycles];
      for (let i = 0; i < toPush.length; i += SYNC_BATCH_MAX_RECORDS_PER_CHUNK) {
        const chunk = toPush.slice(i, i + SYNC_BATCH_MAX_RECORDS_PER_CHUNK);
        const pushRes = await api.push({ records: chunk });
        for (const outcome of pushRes.results) {
          const key = `${outcome.table}:${outcome.id}`;
          if (outcome.status === 'rejected') {
            blockedKeys.add(key);
            pushErrors.push(outcome.message);
          } else if (
            outcome.status === 'stale_conflict' &&
            outcome.canonicalRecord.record.deletedAt === null
          ) {
            // Remote device restored/edited the row more recently — do NOT purge D1 or drop silently!
            blockedKeys.add(key);
            pushErrors.push('A newer cloud edit exists for a deleted item; sync to review it.');
          }
        }
      }
    }

    // 2. Order eligible items child-before-parent (C3) and purge in FK-safe <= 80 chunks.
    const eligible = orderPurgeItemsChildBeforeParent(
      items.filter((item) => !blockedKeys.has(`${item.table}:${item.id}`)),
    );
    const chunks = buildFkSafePurgeChunks(eligible);

    let cloudPurgedTotal = 0;
    for (const chunk of chunks) {
      const resp = await api.purgeItems({
        items: chunk.map((item) => ({ table: item.table, id: item.id })),
      });
      cloudPurgedTotal += resp.purgedTotal;
      for (const item of chunk) {
        flushedKeys.add(`${item.table}:${item.id}`);
      }
    }

    return {
      flushedKeys,
      cloudPurgedTotal,
      error: pushErrors.length > 0 ? (pushErrors[0] ?? 'Some cloud deletions failed.') : null,
    };
  } catch (err) {
    return {
      flushedKeys,
      cloudPurgedTotal: 0,
      error:
        err instanceof Error
          ? err.message
          : 'Could not reach the server to finish permanent deletion; queued for retry when online.',
    };
  }
}

/**
 * Permanently deletes explicitly selected soft-deleted Trash rows:
 * 1. Deletes children before parents locally inside Dexie (capturing any unpushed tombstones).
 * 2. When online & authenticated, pushes captured tombstones *first*, verifies outcomes,
 *    then calls `POST /api/sync/purge-items` child-before-parent so D1 has zero zombie rows.
 * 3. When offline or on error/rejection, atomically enqueues remaining items in
 *    `localState.pendingCloudPurgeIds`.
 */
export async function permanentlyDeleteTrashRefs(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  api: SyncApiClient | null,
  refs: readonly SyncedRecordRef[],
  options: { isOnline: boolean; isAuthenticated: boolean },
): Promise<PermanentDeleteResult> {
  const localRes = await outbox.permanentlyDeleteLocalTombstones(refs);
  if (localRes.purgedRefs.length === 0) {
    return {
      localPurgedTotal: 0,
      cloudPurgedTotal: 0,
      queuedForCloud: 0,
      cloudError: null,
    };
  }

  const tombstoneByKey = new Map<string, SyncPushRecord>();
  for (const t of localRes.capturedTombstones) {
    tombstoneByKey.set(`${t.table}:${t.record.id}`, t);
  }
  const newItems: PendingCloudPurgeItem[] = localRes.purgedRefs.map((ref) => {
    const tombstone = tombstoneByKey.get(`${ref.table}:${ref.id}`);
    return {
      table: ref.table,
      id: ref.id,
      ...(tombstone !== undefined ? { tombstone } : {}),
    };
  });

  if (options.isOnline && options.isAuthenticated && api !== null) {
    const flush = await flushPurgeBatchOnline(api, newItems);
    const remaining = newItems.filter((i) => !flush.flushedKeys.has(`${i.table}:${i.id}`));
    if (remaining.length > 0) {
      const queuedCount = await enqueuePendingCloudPurgeItems(db, remaining);
      return {
        localPurgedTotal: localRes.purgedTotal,
        cloudPurgedTotal: flush.cloudPurgedTotal,
        queuedForCloud: queuedCount,
        cloudError: flush.error,
      };
    }
    return {
      localPurgedTotal: localRes.purgedTotal,
      cloudPurgedTotal: flush.cloudPurgedTotal,
      queuedForCloud: 0,
      cloudError: flush.error,
    };
  }

  const queuedCount = await enqueuePendingCloudPurgeItems(db, newItems);
  return {
    localPurgedTotal: localRes.purgedTotal,
    cloudPurgedTotal: 0,
    queuedForCloud: queuedCount,
    cloudError: null,
  };
}

export async function readLastAutoPurgeAt(db: FinPulseDatabase): Promise<string | null> {
  return readLocalState(LOCAL_STATE_KEYS.lastAutoPurgeAt, z.string().min(1), db);
}

/**
 * Throttled >30-day automatic cleanup sweep:
 * - C2: Always flushes queued `pendingCloudPurgeIds` when online & authenticated even
 *   within the 12h retention-sweep cooldown!
 * - Only advances `lastAutoPurgeAt` once the cloud retention sweep succeeds (so an
 *   offline cold launch never blocks reconnect flushing for 12 hours).
 */
export async function runAutoPurgeSweep(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  api: SyncApiClient | null,
  options: {
    isOnline: boolean;
    isAuthenticated: boolean;
    force?: boolean;
    nowMs?: number;
  },
): Promise<AutoPurgeSweepResult> {
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const queue = await readPendingCloudPurgeQueue(db);
  const canRunCloud = options.isOnline && options.isAuthenticated && api !== null;

  const lastRunIso = await readLastAutoPurgeAt(db);
  const isThrottled =
    options.force !== true &&
    lastRunIso !== null &&
    !Number.isNaN(Date.parse(lastRunIso)) &&
    nowMs - Date.parse(lastRunIso) < AUTO_PURGE_COOLDOWN_MS;

  let cloudPurgedTotal = 0;
  let pendingCloudFlushed = 0;
  let pendingCloudRemaining = queue.length;
  let cloudError: string | null = null;

  if (canRunCloud && queue.length > 0) {
    const flush = await flushPurgeBatchOnline(api, queue);
    pendingCloudFlushed = flush.flushedKeys.size;
    cloudPurgedTotal += flush.cloudPurgedTotal;
    if (flush.flushedKeys.size > 0) {
      await stripRefsFromPendingCloudPurgeQueue(db, flush.flushedKeys, nowIso);
      pendingCloudRemaining = Math.max(0, queue.length - flush.flushedKeys.size);
    }
    if (flush.error !== null) {
      cloudError = flush.error;
    }
  }

  if (isThrottled) {
    return {
      skippedByThrottle: true,
      localPurgedTotal: 0,
      cloudPurgedTotal,
      pendingCloudFlushed,
      pendingCloudRemaining,
      ranAtIso: lastRunIso,
      cloudError,
    };
  }

  const localRes = await outbox.purgeExpiredLocalTombstones(TRASH_RETENTION_DAYS);

  if (canRunCloud) {
    try {
      const purgeResp = await api.purge(TRASH_RETENTION_DAYS);
      cloudPurgedTotal += purgeResp.purgedTotal;
      if (cloudError === null) {
        await writeLocalState(LOCAL_STATE_KEYS.lastAutoPurgeAt, nowIso, db);
      }
    } catch (err) {
      cloudError =
        cloudError ??
        (err instanceof Error
          ? err.message
          : 'Unable to run cloud Trash cleanup right now. Local cleanup succeeded.');
    }
  }

  return {
    skippedByThrottle: false,
    localPurgedTotal: localRes.purgedTotal,
    cloudPurgedTotal,
    pendingCloudFlushed,
    pendingCloudRemaining,
    ranAtIso: canRunCloud && cloudError === null ? nowIso : lastRunIso,
    cloudError,
  };
}

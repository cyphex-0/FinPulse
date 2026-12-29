import { compareAscii, monthOf } from '../../../shared/accounting/normalize';
import { computeSafeToSpend } from '../../../shared/accounting/recurring-and-safe-to-spend';
import type { AccountingSnapshot } from '../../../shared/accounting/types';
import {
  compareMonthKeys,
  diffDaysLocal,
  enumerateMonths,
  isValidLocalDate,
  isValidMonthKey,
  listScheduledDatesInMonth,
  utcToLocalMonthKey,
  type LocalDate,
  type MonthKey,
  type RecurringFrequency,
} from '../../../shared/calendar';
import { DEFAULT_NECESSITY, DEFAULT_TIMEZONE } from '../../../shared/constants';
import { assertSafePaisa, type Paisa } from '../../../shared/money';
import {
  normalizeTags,
  type RecurringOccurrence,
  type RecurringRule,
  type Transaction,
} from '../../../shared/schema';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox, SyncedBatchWriteOp } from '../../sync/outbox';
import {
  registerTransactionLifecycleHooks,
  type TransactionLifecycleHooks,
} from '../transactions/transaction-hooks';

export type RecurringMode = RecurringRule['mode'];

const DEFAULT_LEAD_DAYS = 3;

export interface CreateRecurringRuleInput {
  id?: string;
  title: string;
  amountPaisa: Paisa;
  subCategoryId: string;
  defaultWalletId: string;
  frequency: RecurringFrequency;
  dueDay: number;
  anchorDate: LocalDate;
  mode: RecurringMode;
  necessity?: Transaction['necessity'];
  tags?: readonly string[];
  note?: string | null;
}

export interface UpdateRecurringRulePatch {
  title?: string;
  amountPaisa?: Paisa;
  subCategoryId?: string;
  defaultWalletId?: string;
  frequency?: RecurringFrequency;
  dueDay?: number;
  anchorDate?: LocalDate;
  mode?: RecurringMode;
  isPaused?: boolean;
  necessity?: Transaction['necessity'];
  tags?: readonly string[];
  note?: string | null;
}

export interface MaterializeOptions {
  todayLocalDate: LocalDate;
  timeZone?: string;
  viewMonthKey?: MonthKey;
  ruleId?: string;
}

export interface AutoDeductedItem {
  rule: RecurringRule;
  occurrence: RecurringOccurrence;
  transaction: Transaction;
}

export interface MaterializeResult {
  createdPendingCount: number;
  autoDeducted: AutoDeductedItem[];
}

export interface MarkOccurrencePaidInput {
  ruleId: string;
  cycleKey: string;
  scheduledDate: LocalDate;
  amountPaisa: Paisa;
  walletId: string;
  date: LocalDate;
  note?: string | null;
  tags?: readonly string[];
}

export interface MarkOccurrencePaidResult {
  occurrence: RecurringOccurrence;
  transaction: Transaction;
}

export interface UpcomingBillItem {
  occurrenceId: string | null;
  ruleId: string;
  title: string;
  cycleKey: string;
  scheduledDate: LocalDate;
  amountPaisa: Paisa;
  mode: RecurringMode;
  defaultWalletId: string | null;
  daysUntilDue: number;
  isOverdue: boolean;
  isPriorMonthOverdue: boolean;
  isVirtual: boolean;
}

export interface MonthScheduleItem {
  key: string;
  ruleId: string;
  title: string;
  cycleKey: string;
  scheduledDate: LocalDate;
  amountPaisa: Paisa;
  mode: RecurringMode;
  status: RecurringOccurrence['status'];
  occurrenceId: string | null;
  defaultWalletId: string;
  isPausedRule: boolean;
}

const activeMaterializeChains = new WeakMap<FinPulseDatabase, Promise<void>>();

function normalizeRuleTitle(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error('Bill title cannot be empty.');
  }
  if (trimmed.length > 120) {
    throw new Error('Bill title must be 120 characters or fewer.');
  }
  return trimmed;
}

function normalizeDueDay(day: number): number {
  if (!Number.isInteger(day) || day < 1 || day > 31) {
    throw new Error('Due day must be a whole number between 1 and 31.');
  }
  return day;
}

function cleanNote(note: string | null | undefined): string | null {
  if (note === undefined || note === null) {
    return null;
  }
  const trimmed = note.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function maxMonthKey(a: MonthKey, b: MonthKey): MonthKey {
  return compareMonthKeys(a, b) >= 0 ? a : b;
}

function ruleCycleKey(ruleId: string, cycleKey: string): string {
  return `${ruleId}:${cycleKey}`;
}

export async function createRecurringRule(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: CreateRecurringRuleInput,
): Promise<RecurringRule> {
  const title = normalizeRuleTitle(input.title);
  const amountPaisa = assertSafePaisa(input.amountPaisa, 'Bill amount');
  if (amountPaisa <= 0) {
    throw new Error('Estimated bill amount must be greater than 0.');
  }
  const dueDay = normalizeDueDay(input.dueDay);
  if (!isValidLocalDate(input.anchorDate)) {
    throw new Error('Anchor date must be a valid YYYY-MM-DD date.');
  }

  const [subCat, wallet] = await Promise.all([
    db.categories.get(input.subCategoryId),
    db.wallets.get(input.defaultWalletId),
  ]);
  if (
    subCat === undefined ||
    subCat.deletedAt !== null ||
    subCat.parentId === null ||
    subCat.role !== 'expense'
  ) {
    throw new Error('Select an active expense sub-category.');
  }
  if (
    wallet === undefined ||
    wallet.deletedAt !== null ||
    wallet.isArchived ||
    !wallet.isOnBudget
  ) {
    throw new Error('Select an active On-Budget default wallet.');
  }

  return outbox.putSyncedRecord('recurringRules', {
    id: input.id ?? crypto.randomUUID(),
    title,
    amountPaisa,
    subCategoryId: subCat.id,
    defaultWalletId: wallet.id,
    frequency: input.frequency,
    dueDay,
    anchorDate: input.anchorDate,
    mode: input.mode,
    isPaused: false,
    necessity: input.necessity ?? DEFAULT_NECESSITY,
    tags: normalizeTags(input.tags ?? []),
    note: cleanNote(input.note),
  });
}

export async function updateRecurringRule(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  ruleId: string,
  patch: UpdateRecurringRulePatch,
): Promise<RecurringRule> {
  const existing = await db.recurringRules.get(ruleId);
  if (existing === undefined || existing.deletedAt !== null) {
    throw new Error('Recurring rule not found.');
  }

  const nextTitle = patch.title !== undefined ? normalizeRuleTitle(patch.title) : existing.title;
  const nextAmount =
    patch.amountPaisa !== undefined
      ? assertSafePaisa(patch.amountPaisa, 'Bill amount')
      : existing.amountPaisa;
  if (nextAmount <= 0) {
    throw new Error('Estimated bill amount must be greater than 0.');
  }
  const nextDueDay = patch.dueDay !== undefined ? normalizeDueDay(patch.dueDay) : existing.dueDay;
  const nextAnchorDate = patch.anchorDate ?? existing.anchorDate;
  if (!isValidLocalDate(nextAnchorDate)) {
    throw new Error('Anchor date must be a valid YYYY-MM-DD date.');
  }

  const nextSubCategoryId = patch.subCategoryId ?? existing.subCategoryId;
  if (nextSubCategoryId !== existing.subCategoryId) {
    const subCat = await db.categories.get(nextSubCategoryId);
    if (
      subCat === undefined ||
      subCat.deletedAt !== null ||
      subCat.parentId === null ||
      subCat.role !== 'expense'
    ) {
      throw new Error('Select an active expense sub-category.');
    }
  }

  const nextWalletId = patch.defaultWalletId ?? existing.defaultWalletId;
  if (nextWalletId !== existing.defaultWalletId) {
    const wallet = await db.wallets.get(nextWalletId);
    if (
      wallet === undefined ||
      wallet.deletedAt !== null ||
      wallet.isArchived ||
      !wallet.isOnBudget
    ) {
      throw new Error('Select an active On-Budget default wallet.');
    }
  }

  return outbox.putSyncedRecord('recurringRules', {
    ...existing,
    title: nextTitle,
    amountPaisa: nextAmount,
    subCategoryId: nextSubCategoryId,
    defaultWalletId: nextWalletId,
    frequency: patch.frequency ?? existing.frequency,
    dueDay: nextDueDay,
    anchorDate: nextAnchorDate,
    mode: patch.mode ?? existing.mode,
    isPaused: patch.isPaused ?? existing.isPaused,
    necessity: patch.necessity ?? existing.necessity,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
    note: patch.note !== undefined ? cleanNote(patch.note) : existing.note,
  });
}

export async function setRecurringRulePaused(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  ruleId: string,
  isPaused: boolean,
): Promise<RecurringRule> {
  return updateRecurringRule(outbox, db, ruleId, { isPaused });
}

export async function softDeleteRecurringRule(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  ruleId: string,
): Promise<RecurringRule | null> {
  const existing = await db.recurringRules.get(ruleId);
  if (existing === undefined || existing.deletedAt !== null) {
    return null;
  }
  return outbox.softDeleteSyncedRecord('recurringRules', ruleId);
}

interface SlotResolution {
  ops: SyncedBatchWriteOp[];
  createdPending: number;
  autoDeduct?: { rule: RecurringRule; occId: string; txId: string };
}

function resolveRecurringSlotOps(params: {
  rule: RecurringRule;
  slot: { cycleKey: string; scheduledDate: LocalDate };
  existingOcc: RecurringOccurrence | undefined;
  existingTx: Transaction | undefined;
  todayLocalDate: LocalDate;
  nowIso: string;
}): SlotResolution {
  const { rule, slot, existingOcc, existingTx, todayLocalDate, nowIso } = params;

  // Promote an existing active `pending` occurrence when a rule was switched from
  // `reserve_manual` -> `auto_deduct` or explicitly unskipped once dueDate arrives.
  if (existingOcc !== undefined) {
    const canPromotePendingAutoDeduct =
      existingOcc.deletedAt === null &&
      existingOcc.status === 'pending' &&
      rule.mode === 'auto_deduct' &&
      slot.scheduledDate <= todayLocalDate;

    if (!canPromotePendingAutoDeduct) {
      return { ops: [], createdPending: 0 };
    }

    const txId = existingTx?.id ?? crypto.randomUUID();
    const txOp: SyncedBatchWriteOp = {
      table: 'transactions',
      record: {
        ...(existingTx !== undefined ? existingTx : {}),
        id: txId,
        deletedAt: null,
        kind: 'expense',
        date: slot.scheduledDate,
        occurredAt: existingTx?.occurredAt ?? nowIso,
        totalAmountPaisa: rule.amountPaisa,
        walletId: rule.defaultWalletId,
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: rule.subCategoryId,
        isSplit: false,
        necessity: rule.necessity,
        tags: rule.tags,
        note: rule.note ?? `${rule.title} (Auto-deducted)`,
        tuitionStudentId: null,
        recurringRuleId: rule.id,
        recurringCycleKey: slot.cycleKey,
        sourceDebtEntryId: null,
      },
    };
    const occOp: SyncedBatchWriteOp = {
      table: 'recurringOccurrences',
      record: {
        ...existingOcc,
        deletedAt: null,
        scheduledDate: slot.scheduledDate,
        status: 'paid',
        actualAmountPaisa: rule.amountPaisa,
        linkedTransactionId: txId,
      },
    };
    return {
      ops: [txOp, occOp],
      createdPending: 0,
      autoDeduct: { rule, occId: existingOcc.id, txId },
    };
  }

  // If a matching active transaction already exists (partial pull race), link without duplicating.
  if (existingTx !== undefined) {
    if (existingTx.deletedAt !== null) {
      return { ops: [], createdPending: 0 };
    }
    return {
      ops: [
        {
          table: 'recurringOccurrences',
          record: {
            id: crypto.randomUUID(),
            ruleId: rule.id,
            cycleKey: slot.cycleKey,
            scheduledDate: slot.scheduledDate,
            status: 'paid',
            actualAmountPaisa: existingTx.totalAmountPaisa,
            linkedTransactionId: existingTx.id,
          },
        },
      ],
      createdPending: 0,
    };
  }

  if (rule.mode === 'reserve_manual') {
    return {
      ops: [
        {
          table: 'recurringOccurrences',
          record: {
            id: crypto.randomUUID(),
            ruleId: rule.id,
            cycleKey: slot.cycleKey,
            scheduledDate: slot.scheduledDate,
            status: 'pending',
            actualAmountPaisa: null,
            linkedTransactionId: null,
          },
        },
      ],
      createdPending: 1,
    };
  }

  // auto_deduct dual-device safety guard: never pre-insert pending rows for future dates.
  // Phase 3's computeSafeToSpend already reserves unmaterialized future scheduled dates virtually.
  if (slot.scheduledDate > todayLocalDate) {
    return { ops: [], createdPending: 0 };
  }

  const txId = crypto.randomUUID();
  const occId = crypto.randomUUID();
  return {
    ops: [
      {
        table: 'transactions',
        record: {
          id: txId,
          kind: 'expense',
          date: slot.scheduledDate, // strictly dueDate, never today
          occurredAt: nowIso,
          totalAmountPaisa: rule.amountPaisa,
          walletId: rule.defaultWalletId,
          targetWalletId: null,
          linkedParentTransactionId: null,
          subCategoryId: rule.subCategoryId,
          isSplit: false,
          necessity: rule.necessity,
          tags: rule.tags,
          note: rule.note ?? `${rule.title} (Auto-deducted)`,
          tuitionStudentId: null,
          recurringRuleId: rule.id,
          recurringCycleKey: slot.cycleKey,
          sourceDebtEntryId: null,
        },
      },
      {
        table: 'recurringOccurrences',
        record: {
          id: occId,
          ruleId: rule.id,
          cycleKey: slot.cycleKey,
          scheduledDate: slot.scheduledDate,
          status: 'paid',
          actualAmountPaisa: rule.amountPaisa,
          linkedTransactionId: txId,
        },
      },
    ],
    createdPending: 0,
    autoDeduct: { rule, occId, txId },
  };
}

async function runMaterializationPass(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  options: MaterializeOptions,
): Promise<MaterializeResult> {
  const { todayLocalDate, timeZone = DEFAULT_TIMEZONE, viewMonthKey, ruleId } = options;
  if (!isValidLocalDate(todayLocalDate)) {
    throw new Error('todayLocalDate must be a valid YYYY-MM-DD date.');
  }
  if (viewMonthKey !== undefined && !isValidMonthKey(viewMonthKey)) {
    throw new Error('viewMonthKey must be a valid YYYY-MM month key.');
  }

  const todayMonthKey = monthOf(todayLocalDate);
  const [allRules, allOccs, allTxs] = await Promise.all([
    ruleId !== undefined
      ? db.recurringRules.where('id').equals(ruleId).toArray()
      : db.recurringRules.toArray(),
    ruleId !== undefined
      ? db.recurringOccurrences.where('ruleId').equals(ruleId).toArray()
      : db.recurringOccurrences.toArray(),
    ruleId !== undefined
      ? db.transactions.where('recurringRuleId').equals(ruleId).toArray()
      : db.transactions.toArray(),
  ]);

  const activeRules = allRules.filter((r) => r.deletedAt === null && !r.isPaused);
  if (activeRules.length === 0) {
    return { createdPendingCount: 0, autoDeducted: [] };
  }

  // Pre-indexed maps eliminate N+1 IndexedDB queries inside nested loops.
  const occByKey = new Map<string, RecurringOccurrence>();
  for (const occ of allOccs) {
    occByKey.set(ruleCycleKey(occ.ruleId, occ.cycleKey), occ);
  }
  const txByKey = new Map<string, Transaction>();
  for (const tx of allTxs) {
    if (tx.recurringRuleId !== null && tx.recurringCycleKey !== null) {
      txByKey.set(ruleCycleKey(tx.recurringRuleId, tx.recurringCycleKey), tx);
    }
  }

  const ops: SyncedBatchWriteOp[] = [];
  const autoDeductedQueue: Array<{ rule: RecurringRule; occId: string; txId: string }> = [];
  const nowIso = new Date().toISOString();
  let createdPendingCount = 0;

  for (const rule of activeRules) {
    const startMonth = maxMonthKey(
      monthOf(rule.anchorDate),
      utcToLocalMonthKey(rule.createdAt, timeZone),
    );
    const targetMonthsSet = new Set<MonthKey>(enumerateMonths(startMonth, todayMonthKey));
    if (viewMonthKey !== undefined && compareMonthKeys(viewMonthKey, startMonth) >= 0) {
      targetMonthsSet.add(viewMonthKey);
    }
    const targetMonths = [...targetMonthsSet].sort(compareMonthKeys);

    for (const mKey of targetMonths) {
      const scheduled = listScheduledDatesInMonth(
        { frequency: rule.frequency, dueDay: rule.dueDay, anchorDate: rule.anchorDate },
        mKey,
      );
      for (const slot of scheduled) {
        const key = ruleCycleKey(rule.id, slot.cycleKey);
        const resolved = resolveRecurringSlotOps({
          rule,
          slot,
          existingOcc: occByKey.get(key),
          existingTx: txByKey.get(key),
          todayLocalDate,
          nowIso,
        });
        ops.push(...resolved.ops);
        createdPendingCount += resolved.createdPending;
        if (resolved.autoDeduct !== undefined) {
          autoDeductedQueue.push(resolved.autoDeduct);
        }
      }
    }
  }

  if (ops.length === 0) {
    return { createdPendingCount: 0, autoDeducted: [] };
  }

  const written = await outbox.putSyncedRecordsBatch(ops);
  const writtenTxById = new Map<string, Transaction>();
  const writtenOccById = new Map<string, RecurringOccurrence>();
  for (const item of written) {
    if (item.table === 'transactions') {
      writtenTxById.set(item.record.id, item.record);
    } else if (item.table === 'recurringOccurrences') {
      writtenOccById.set(item.record.id, item.record);
    }
  }

  const autoDeducted: AutoDeductedItem[] = [];
  for (const entry of autoDeductedQueue) {
    const tx = writtenTxById.get(entry.txId);
    const occ = writtenOccById.get(entry.occId);
    if (tx !== undefined && occ !== undefined) {
      autoDeducted.push({ rule: entry.rule, occurrence: occ, transaction: tx });
    }
  }
  return { createdPendingCount, autoDeducted };
}

/**
 * Deterministic, single-flight-queued recurring occurrence materializer.
 */
export async function materializeRecurringOccurrences(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  options: MaterializeOptions,
): Promise<MaterializeResult> {
  const previous = activeMaterializeChains.get(db) ?? Promise.resolve();
  let result: MaterializeResult = { createdPendingCount: 0, autoDeducted: [] };
  const next = previous
    .catch(() => undefined)
    .then(async () => {
      result = await runMaterializationPass(outbox, db, options);
    });
  activeMaterializeChains.set(db, next);
  try {
    await next;
  } finally {
    if (activeMaterializeChains.get(db) === next) {
      activeMaterializeChains.delete(db);
    }
  }
  return result;
}

/**
 * Marks a single recurring cycle paid (allowing variable amounts e.g. electricity bills).
 * Revives existing soft-deleted `transactions` / `recurringOccurrences` tombstones matching
 * the unique `(ruleId, cycleKey)` keys in place to avoid IndexedDB/D1 ConstraintError.
 */
export async function markOccurrencePaid(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: MarkOccurrencePaidInput,
): Promise<MarkOccurrencePaidResult> {
  const amountPaisa = assertSafePaisa(input.amountPaisa, 'Payment amount');
  if (amountPaisa <= 0) {
    throw new Error('Payment amount must be greater than 0.');
  }
  if (!isValidLocalDate(input.date) || !isValidLocalDate(input.scheduledDate)) {
    throw new Error('Payment and scheduled dates must be valid YYYY-MM-DD dates.');
  }

  const [rule, wallet, existingOcc, existingTx] = await Promise.all([
    db.recurringRules.get(input.ruleId),
    db.wallets.get(input.walletId),
    db.recurringOccurrences
      .where('[ruleId+cycleKey]')
      .equals([input.ruleId, input.cycleKey])
      .first(),
    db.transactions
      .where('[recurringRuleId+recurringCycleKey]')
      .equals([input.ruleId, input.cycleKey])
      .first(),
  ]);

  if (rule === undefined || rule.deletedAt !== null) {
    throw new Error('Recurring rule not found.');
  }
  if (wallet === undefined || wallet.deletedAt !== null || !wallet.isOnBudget) {
    throw new Error('Select an active On-Budget wallet to pay this bill.');
  }

  const nowIso = new Date().toISOString();
  const txId = existingTx?.id ?? crypto.randomUUID();
  const occId = existingOcc?.id ?? crypto.randomUUID();
  const note = cleanNote(input.note ?? rule.note ?? rule.title);
  const tags = normalizeTags(input.tags ?? rule.tags);

  const txOp: SyncedBatchWriteOp = {
    table: 'transactions',
    record: {
      ...(existingTx !== undefined ? existingTx : {}),
      id: txId,
      deletedAt: null,
      kind: 'expense',
      date: input.date,
      occurredAt: existingTx?.occurredAt ?? nowIso,
      totalAmountPaisa: amountPaisa,
      walletId: wallet.id,
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: rule.subCategoryId,
      isSplit: false,
      necessity: rule.necessity,
      tags,
      note,
      tuitionStudentId: null,
      recurringRuleId: rule.id,
      recurringCycleKey: input.cycleKey,
      sourceDebtEntryId: null,
    },
  };

  const occOp: SyncedBatchWriteOp = {
    table: 'recurringOccurrences',
    record: {
      ...(existingOcc !== undefined ? existingOcc : {}),
      id: occId,
      deletedAt: null,
      ruleId: rule.id,
      cycleKey: input.cycleKey,
      scheduledDate: input.scheduledDate,
      status: 'paid',
      actualAmountPaisa: amountPaisa,
      linkedTransactionId: txId,
    },
  };

  const written = await outbox.putSyncedRecordsBatch([txOp, occOp]);
  const savedTx = written.find((w) => w.table === 'transactions')?.record as Transaction;
  const savedOcc = written.find((w) => w.table === 'recurringOccurrences')
    ?.record as RecurringOccurrence;
  return { occurrence: savedOcc, transaction: savedTx };
}

export async function skipOccurrenceCycle(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: { ruleId: string; cycleKey: string; scheduledDate: LocalDate },
): Promise<RecurringOccurrence> {
  if (!isValidLocalDate(input.scheduledDate)) {
    throw new Error('scheduledDate must be a valid YYYY-MM-DD date.');
  }
  const existing = await db.recurringOccurrences
    .where('[ruleId+cycleKey]')
    .equals([input.ruleId, input.cycleKey])
    .first();

  if (existing !== undefined && existing.deletedAt === null && existing.status === 'paid') {
    throw new Error('This cycle is already paid. Delete or undo its expense first to skip it.');
  }

  return outbox.putSyncedRecord('recurringOccurrences', {
    ...(existing !== undefined ? existing : {}),
    id: existing?.id ?? crypto.randomUUID(),
    deletedAt: null,
    ruleId: input.ruleId,
    cycleKey: input.cycleKey,
    scheduledDate: existing?.scheduledDate ?? input.scheduledDate,
    status: 'skipped',
    actualAmountPaisa: null,
    linkedTransactionId: null,
  });
}

export async function unskipOccurrenceCycle(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  occurrenceId: string,
): Promise<RecurringOccurrence> {
  const existing = await db.recurringOccurrences.get(occurrenceId);
  if (existing === undefined || existing.deletedAt !== null) {
    throw new Error('Recurring occurrence not found.');
  }
  return outbox.putSyncedRecord('recurringOccurrences', {
    ...existing,
    status: 'pending',
    actualAmountPaisa: null,
    linkedTransactionId: null,
  });
}

/**
 * Reverses one or more auto-deducted occurrences in a single atomic batch:
 * soft-deletes linked transactions AND marks occurrences `skipped` directly
 * (avoiding `onAfterDelete` double-writes and preventing immediate re-charge).
 */
export async function undoAutoDeductOccurrences(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  occurrenceIds: readonly string[],
): Promise<number> {
  if (occurrenceIds.length === 0) {
    return 0;
  }
  const nowIso = new Date().toISOString();
  const ops: SyncedBatchWriteOp[] = [];
  let count = 0;

  for (const occId of occurrenceIds) {
    const occ = await db.recurringOccurrences.get(occId);
    if (occ === undefined || occ.deletedAt !== null) {
      continue;
    }
    const tx =
      occ.linkedTransactionId !== null
        ? await db.transactions.get(occ.linkedTransactionId)
        : await db.transactions
            .where('[recurringRuleId+recurringCycleKey]')
            .equals([occ.ruleId, occ.cycleKey])
            .first();

    if (tx !== undefined && tx.deletedAt === null) {
      ops.push({ table: 'transactions', record: { ...tx, deletedAt: nowIso } });
    }
    ops.push({
      table: 'recurringOccurrences',
      record: {
        ...occ,
        status: 'skipped',
        actualAmountPaisa: null,
        linkedTransactionId: null,
      },
    });
    count += 1;
  }

  if (ops.length > 0) {
    await outbox.putSyncedRecordsBatch(ops);
  }
  return count;
}

/**
 * Registers Phase 6 transaction lifecycle hooks so editing, deleting, or Undo-restoring
 * a recurring-linked expense keeps `recurringOccurrences` synchronized automatically.
 */
export function registerRecurringLifecycleHooks(
  db: FinPulseDatabase,
  outbox: SyncOutbox,
): () => void {
  const hooks: TransactionLifecycleHooks = {
    async onAfterSave(event) {
      const tx = event.transaction;
      if (tx.kind !== 'expense' || tx.recurringRuleId === null || tx.recurringCycleKey === null) {
        return;
      }
      const occ = await db.recurringOccurrences
        .where('[ruleId+cycleKey]')
        .equals([tx.recurringRuleId, tx.recurringCycleKey])
        .first();
      if (occ === undefined || occ.deletedAt !== null) {
        return;
      }
      if (
        occ.status === 'paid' &&
        occ.linkedTransactionId === tx.id &&
        occ.actualAmountPaisa === tx.totalAmountPaisa
      ) {
        return;
      }
      await outbox.putSyncedRecord('recurringOccurrences', {
        ...occ,
        status: 'paid',
        linkedTransactionId: tx.id,
        actualAmountPaisa: tx.totalAmountPaisa,
      });
    },

    async onAfterDelete(payload) {
      if (payload.hadRecurringRuleId === null || payload.hadRecurringRuleId === undefined) {
        return;
      }
      const tx = await db.transactions.get(payload.transactionId);
      if (tx === undefined || tx.recurringRuleId === null || tx.recurringCycleKey === null) {
        return;
      }
      const [rule, occ] = await Promise.all([
        db.recurringRules.get(tx.recurringRuleId),
        db.recurringOccurrences
          .where('[ruleId+cycleKey]')
          .equals([tx.recurringRuleId, tx.recurringCycleKey])
          .first(),
      ]);
      if (occ === undefined || occ.deletedAt !== null) {
        return;
      }
      const nextStatus: RecurringOccurrence['status'] =
        rule?.mode === 'auto_deduct' ? 'skipped' : 'pending';
      await outbox.putSyncedRecord('recurringOccurrences', {
        ...occ,
        status: nextStatus,
        linkedTransactionId: null,
        actualAmountPaisa: null,
      });
    },

    async onAfterRestore(payload) {
      if (payload.hadRecurringRuleId === null || payload.hadRecurringRuleId === undefined) {
        return;
      }
      const tx = await db.transactions.get(payload.transactionId);
      if (
        tx === undefined ||
        tx.deletedAt !== null ||
        tx.recurringRuleId === null ||
        tx.recurringCycleKey === null
      ) {
        return;
      }
      const occ = await db.recurringOccurrences
        .where('[ruleId+cycleKey]')
        .equals([tx.recurringRuleId, tx.recurringCycleKey])
        .first();
      if (occ === undefined || occ.deletedAt !== null) {
        return;
      }
      await outbox.putSyncedRecord('recurringOccurrences', {
        ...occ,
        status: 'paid',
        linkedTransactionId: tx.id,
        actualAmountPaisa: tx.totalAmountPaisa,
      });
    },
  };

  return registerTransactionLifecycleHooks(hooks);
}

/**
 * Pure selector combining overdue prior-month bills and current-month pending/virtual bills
 * (both `reserve_manual` AND unmaterialized future `auto_deduct`!) within `leadDays`.
 */
export function buildUpcomingBillItems(
  snapshot: AccountingSnapshot,
  todayLocalDate: LocalDate,
  leadDays: number = DEFAULT_LEAD_DAYS,
): UpcomingBillItem[] {
  const currentMonthKey = monthOf(todayLocalDate);
  const safeLeadDays = Math.max(0, Math.floor(leadDays));
  const sts = computeSafeToSpend(snapshot, currentMonthKey, 0);
  const rulesById = new Map(
    snapshot.recurringRules.filter((r) => r.deletedAt === null).map((r) => [r.id, r]),
  );

  const items: UpcomingBillItem[] = [];

  for (const bill of sts.overduePriorMonthBills) {
    items.push({
      occurrenceId: bill.occurrenceId,
      ruleId: bill.ruleId,
      title: bill.title,
      cycleKey: bill.cycleKey,
      scheduledDate: bill.scheduledDate,
      amountPaisa: bill.amountPaisa,
      mode: bill.mode,
      defaultWalletId: rulesById.get(bill.ruleId)?.defaultWalletId ?? null,
      daysUntilDue: diffDaysLocal(bill.scheduledDate, todayLocalDate),
      isOverdue: true,
      isPriorMonthOverdue: true,
      isVirtual: false,
    });
  }

  for (const bill of sts.reservedBills) {
    const daysUntilDue = diffDaysLocal(bill.scheduledDate, todayLocalDate);
    if (daysUntilDue > safeLeadDays) {
      continue;
    }
    items.push({
      occurrenceId: bill.occurrenceId,
      ruleId: bill.ruleId,
      title: bill.title,
      cycleKey: bill.cycleKey,
      scheduledDate: bill.scheduledDate,
      amountPaisa: bill.amountPaisa,
      mode: bill.mode,
      defaultWalletId: rulesById.get(bill.ruleId)?.defaultWalletId ?? null,
      daysUntilDue,
      isOverdue: daysUntilDue < 0,
      isPriorMonthOverdue: false,
      isVirtual: bill.isVirtual,
    });
  }

  items.sort(
    (a, b) => compareAscii(a.scheduledDate, b.scheduledDate) || compareAscii(a.title, b.title),
  );
  return items;
}

/**
 * Builds the viewed month's recurring schedule, including historical paid/skipped rows
 * belonging to rules that were later paused.
 */
export function buildMonthScheduleItems(
  rules: readonly RecurringRule[],
  occurrences: readonly RecurringOccurrence[],
  monthKey: MonthKey,
): MonthScheduleItem[] {
  const rulesById = new Map(rules.filter((r) => r.deletedAt === null).map((r) => [r.id, r]));
  const occByKey = new Map<string, RecurringOccurrence>();
  for (const occ of occurrences) {
    if (occ.deletedAt === null) {
      occByKey.set(ruleCycleKey(occ.ruleId, occ.cycleKey), occ);
    }
  }

  const seen = new Set<string>();
  const rows: MonthScheduleItem[] = [];

  for (const rule of rulesById.values()) {
    if (rule.isPaused) {
      continue;
    }
    const slots = listScheduledDatesInMonth(
      { frequency: rule.frequency, dueDay: rule.dueDay, anchorDate: rule.anchorDate },
      monthKey,
    );
    for (const slot of slots) {
      const key = ruleCycleKey(rule.id, slot.cycleKey);
      seen.add(key);
      const occ = occByKey.get(key);
      rows.push({
        key,
        ruleId: rule.id,
        title: rule.title,
        cycleKey: slot.cycleKey,
        scheduledDate: occ?.scheduledDate ?? slot.scheduledDate,
        amountPaisa: occ?.actualAmountPaisa ?? rule.amountPaisa,
        mode: rule.mode,
        status: occ?.status ?? 'pending',
        occurrenceId: occ?.id ?? null,
        defaultWalletId: rule.defaultWalletId,
        isPausedRule: false,
      });
    }
  }

  // Keep already-paid / skipped historical occurrences visible even if their rule is paused.
  for (const occ of occByKey.values()) {
    const key = ruleCycleKey(occ.ruleId, occ.cycleKey);
    if (seen.has(key) || monthOf(occ.scheduledDate) !== monthKey || occ.status === 'pending') {
      continue;
    }
    const rule = rulesById.get(occ.ruleId);
    if (rule === undefined) {
      continue;
    }
    rows.push({
      key,
      ruleId: rule.id,
      title: rule.title,
      cycleKey: occ.cycleKey,
      scheduledDate: occ.scheduledDate,
      amountPaisa: occ.actualAmountPaisa ?? rule.amountPaisa,
      mode: rule.mode,
      status: occ.status,
      occurrenceId: occ.id,
      defaultWalletId: rule.defaultWalletId,
      isPausedRule: rule.isPaused,
    });
  }

  rows.sort(
    (a, b) => compareAscii(a.scheduledDate, b.scheduledDate) || compareAscii(a.title, b.title),
  );
  return rows;
}

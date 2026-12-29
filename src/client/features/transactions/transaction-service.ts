import { isValidLocalDate, type LocalDate } from '../../../shared/calendar';
import { APP_PREFERENCES_SINGLETON_ID, DEFAULT_NECESSITY } from '../../../shared/constants';
import { addPaisa, assertSafePaisa, subPaisa, sumPaisa, type Paisa } from '../../../shared/money';
import {
  normalizeTags,
  validateSplitGroup,
  type AppPreferences,
  type Transaction,
  type TransactionSplit,
  type Wallet,
} from '../../../shared/schema';
import { createDefaultPreferences } from '../../../shared/seeds';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox, SyncedBatchWriteOp, SyncedRecordRef } from '../../sync/outbox';
import { assertDebtInvariant } from '../debts/debt-invariants';
import {
  getLinkedFeeTransactions,
  restoreTransferWithFeeCascade,
  softDeleteTransferWithFeeCascade,
} from '../transfers/transfer-service';
import {
  mergeLifecycleHooks,
  type TransactionLifecycleHooks,
  type UndoDeletePayload,
} from './transaction-hooks';

export type Necessity = Transaction['necessity'];

export interface SplitLineInput {
  id?: string;
  subCategoryId: string;
  amountPaisa: Paisa;
  necessity?: Necessity;
  tags?: readonly string[];
  note?: string | null;
}

export interface CreateExpenseInput {
  id?: string;
  walletId: string;
  totalAmountPaisa: Paisa;
  date: LocalDate;
  occurredAt?: string;
  subCategoryId?: string | null;
  necessity?: Necessity;
  tags?: readonly string[];
  note?: string | null;
  isSplit?: boolean;
  splits?: readonly SplitLineInput[];
  allowOffBudgetWallet?: boolean;
}

export interface UpdateTransactionInput {
  id: string;
  walletId: string;
  totalAmountPaisa: Paisa;
  date: LocalDate;
  subCategoryId?: string | null;
  necessity?: Necessity;
  tags?: readonly string[];
  note?: string | null;
  isSplit?: boolean;
  splits?: readonly SplitLineInput[];
  allowOffBudgetWallet?: boolean;
}

export interface TransactionMutationResult {
  transaction: Transaction;
  splits: TransactionSplit[];
  removedSplitIds: string[];
}

export interface TodaySubCategoryEntry {
  key: string;
  transactionId: string;
  splitId: string | null;
  isSplitLine: boolean;
  walletId: string;
  amountPaisa: Paisa;
  necessity: Necessity;
  note: string | null;
  tags: string[];
  occurredAt: string;
  date: LocalDate;
  linkedParentTransactionId: string | null;
}

export interface TodaySubCategorySummary {
  entries: TodaySubCategoryEntry[];
  totalPaisa: Paisa;
}

const MAX_PRESET_CHIPS = 12;

function cleanNote(note: string | null | undefined): string | null {
  if (note === undefined || note === null) {
    return null;
  }
  const trimmed = note.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolves the default wallet for general Expense logging:
 * prefers active `isDefault && isOnBudget`, falling back to first active On-Budget wallet.
 */
export function resolveDefaultExpenseWallet(wallets: readonly Wallet[]): Wallet | null {
  const activeOnBudget = wallets
    .filter((w) => w.deletedAt === null && !w.isArchived && w.isOnBudget)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  return activeOnBudget.find((w) => w.isDefault) ?? activeOnBudget[0] ?? null;
}

export function validateExpenseWallet(
  wallet: Wallet | undefined,
  options?: { allowOffBudget?: boolean },
): Wallet {
  if (wallet === undefined || wallet.deletedAt !== null) {
    throw new Error('Selected wallet is not available.');
  }
  if (options?.allowOffBudget !== true && !wallet.isOnBudget) {
    throw new Error(
      'General expenses must use an On-Budget wallet. Transfer funds from Savings/Investments to an On-Budget wallet first.',
    );
  }
  return wallet;
}

/**
 * Accumulates a Quick-Add preset chip onto the current Taka input text cleanly
 * using integer paisa math — handles empty, `0`, plain numbers, valid calculator
 * expressions (`20+35`), and malformed text safely without creating syntax errors.
 */
export function accumulatePresetAmountInput(currentText: string, presetPaisa: Paisa): string {
  const safePreset = assertSafePaisa(presetPaisa, 'Preset amount');
  if (safePreset <= 0) {
    return currentText;
  }
  const parsed = parseAmountInputText(currentText, {
    allowEmpty: true,
    allowZero: true,
    allowNegative: false,
  });
  if (parsed.error !== null || parsed.paisa === null || parsed.paisa <= 0) {
    return formatPaisaForInput(safePreset);
  }
  return formatPaisaForInput(addPaisa(parsed.paisa, safePreset));
}

export function computeSplitRemainingPaisa(
  totalPaisa: Paisa,
  lines: readonly { amountPaisa: Paisa }[],
): Paisa {
  const safeTotal = assertSafePaisa(totalPaisa, 'Total amount');
  const lineSum = sumPaisa(lines.map((line) => line.amountPaisa));
  return subPaisa(safeTotal, lineSum);
}

function validateSplitLinesOrThrow(
  totalAmountPaisa: Paisa,
  splits: readonly SplitLineInput[] | undefined,
): readonly SplitLineInput[] {
  if (splits === undefined || splits.length < 2) {
    throw new Error('Split transactions require at least 2 lines.');
  }
  for (let i = 0; i < splits.length; i += 1) {
    const line = splits[i];
    if (line === undefined) {
      continue;
    }
    if (line.subCategoryId.trim().length === 0) {
      throw new Error(`Split line ${String(i + 1)} requires a sub-category.`);
    }
    const amt = assertSafePaisa(line.amountPaisa, `Split line ${String(i + 1)} amount`);
    if (amt <= 0) {
      throw new Error(`Split line ${String(i + 1)} amount must be greater than 0.`);
    }
  }
  const remaining = computeSplitRemainingPaisa(totalAmountPaisa, splits);
  if (remaining !== 0) {
    throw new Error('Split lines must sum exactly to the total amount (Remaining must be ৳0).');
  }
  return splits;
}

function buildSplitRecords(
  transactionId: string,
  lines: readonly SplitLineInput[],
  existingById: ReadonlyMap<string, TransactionSplit>,
): TransactionSplit[] {
  const nowIso = new Date().toISOString();
  return lines.map((line) => {
    const existing = line.id !== undefined ? existingById.get(line.id) : undefined;
    const id = line.id ?? crypto.randomUUID();
    return {
      id,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: existing?.updatedAt ?? nowIso,
      deletedAt: null,
      deviceId: existing?.deviceId ?? 'local',
      syncSeq: existing?.syncSeq ?? 0,
      transactionId,
      subCategoryId: line.subCategoryId,
      amountPaisa: line.amountPaisa,
      necessity: line.necessity ?? DEFAULT_NECESSITY,
      tags: normalizeTags(line.tags ?? []),
      note: cleanNote(line.note),
    };
  });
}

function resolveSplitHeaderNecessity(lines: readonly SplitLineInput[]): Necessity {
  if (lines.length === 0) {
    return DEFAULT_NECESSITY;
  }
  return lines.every((line) => (line.necessity ?? DEFAULT_NECESSITY) === 'want')
    ? 'want'
    : 'essential';
}

async function runAfterSaveHooks(
  hooks: TransactionLifecycleHooks | undefined,
  event: {
    transaction: Transaction;
    splits: readonly TransactionSplit[];
    isNew: boolean;
    previousTransaction?: Transaction;
  },
): Promise<void> {
  for (const h of mergeLifecycleHooks(hooks)) {
    await h.onAfterSave?.(event);
  }
}

export async function createExpenseTransaction(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: CreateExpenseInput,
  hooks?: TransactionLifecycleHooks,
): Promise<TransactionMutationResult> {
  if (!isValidLocalDate(input.date)) {
    throw new Error('Transaction date must be a valid YYYY-MM-DD date.');
  }
  const safeTotal = assertSafePaisa(input.totalAmountPaisa, 'Expense amount');
  if (safeTotal <= 0) {
    throw new Error('Expense amount must be greater than 0.');
  }

  const wallet = await db.wallets.get(input.walletId);
  validateExpenseWallet(wallet, {
    ...(input.allowOffBudgetWallet !== undefined
      ? { allowOffBudget: input.allowOffBudgetWallet }
      : {}),
  });

  const isSplit = input.isSplit === true;
  const txId = input.id ?? crypto.randomUUID();
  const occurredAt = input.occurredAt ?? new Date().toISOString();
  const note = cleanNote(input.note);
  const tags = normalizeTags(input.tags ?? []);

  if (isSplit) {
    const validatedLines = validateSplitLinesOrThrow(safeTotal, input.splits);
    const splitRecords = buildSplitRecords(txId, validatedLines, new Map());
    const headerDraft: Transaction = {
      id: txId,
      createdAt: occurredAt,
      updatedAt: occurredAt,
      deletedAt: null,
      deviceId: 'local',
      syncSeq: 0,
      kind: 'expense',
      date: input.date,
      occurredAt,
      totalAmountPaisa: safeTotal,
      walletId: input.walletId,
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: null,
      isSplit: true,
      necessity: input.necessity ?? resolveSplitHeaderNecessity(validatedLines),
      tags,
      note,
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    };

    const invariant = validateSplitGroup(headerDraft, splitRecords);
    if (!invariant.ok) {
      throw new Error(invariant.error ?? 'Split receipt validation failed.');
    }

    const ops: SyncedBatchWriteOp[] = [
      { table: 'transactions', record: headerDraft },
      ...splitRecords.map((split): SyncedBatchWriteOp => ({
        table: 'transactionSplits',
        record: split,
      })),
    ];
    const written = await outbox.putSyncedRecordsBatch(ops);
    const savedHeader = written[0]?.record as Transaction;
    const savedSplits = written.slice(1).map((item) => item.record as TransactionSplit);
    await runAfterSaveHooks(hooks, {
      transaction: savedHeader,
      splits: savedSplits,
      isNew: true,
    });
    return { transaction: savedHeader, splits: savedSplits, removedSplitIds: [] };
  }

  const subCategoryId = input.subCategoryId?.trim() ?? '';
  if (subCategoryId.length === 0) {
    throw new Error('Select a sub-category for this expense.');
  }
  const subCat = await db.categories.get(subCategoryId);
  if (!subCat || subCat.deletedAt !== null || subCat.parentId === null) {
    throw new Error('Selected sub-category is not available.');
  }

  const saved = await outbox.putSyncedRecord('transactions', {
    id: txId,
    kind: 'expense',
    date: input.date,
    occurredAt,
    totalAmountPaisa: safeTotal,
    walletId: input.walletId,
    targetWalletId: null,
    linkedParentTransactionId: null,
    subCategoryId,
    isSplit: false,
    necessity: input.necessity ?? DEFAULT_NECESSITY,
    tags,
    note,
    tuitionStudentId: null,
    recurringRuleId: null,
    recurringCycleKey: null,
    sourceDebtEntryId: null,
  });
  await runAfterSaveHooks(hooks, { transaction: saved, splits: [], isNew: true });
  return { transaction: saved, splits: [], removedSplitIds: [] };
}

export async function updateTransaction(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: UpdateTransactionInput,
  hooks?: TransactionLifecycleHooks,
): Promise<TransactionMutationResult> {
  const existing = await db.transactions.get(input.id);
  if (!existing || existing.deletedAt !== null) {
    throw new Error('Transaction not found.');
  }
  if (existing.kind === 'transfer') {
    throw new Error('Edit transfers through the Transfer drawer so linked fees stay in sync.');
  }
  if (existing.kind === 'debt_movement') {
    throw new Error('Edit debt movements from the Receivables & Payables ledger.');
  }
  if (!isValidLocalDate(input.date)) {
    throw new Error('Transaction date must be a valid YYYY-MM-DD date.');
  }

  const existingSplits = await db.transactionSplits
    .where('transactionId')
    .equals(existing.id)
    .toArray();
  const activeExistingSplits = existingSplits.filter((s) => s.deletedAt === null);
  const existingSplitById = new Map(existingSplits.map((s) => [s.id, s]));

  if (existing.kind === 'balance_adjustment') {
    const safeSigned = assertSafePaisa(input.totalAmountPaisa, 'Adjustment amount');
    if (safeSigned === 0) {
      throw new Error('Balance adjustment amount must be non-zero.');
    }
    const updated = await outbox.putSyncedRecord('transactions', {
      ...existing,
      date: input.date,
      walletId: input.walletId,
      totalAmountPaisa: safeSigned,
      note: input.note !== undefined ? cleanNote(input.note) : existing.note,
    });
    await runAfterSaveHooks(hooks, {
      transaction: updated,
      splits: [],
      isNew: false,
      previousTransaction: existing,
    });
    return { transaction: updated, splits: [], removedSplitIds: [] };
  }

  const safeTotal = assertSafePaisa(input.totalAmountPaisa, 'Transaction amount');
  if (safeTotal <= 0) {
    throw new Error('Amount must be greater than 0.');
  }

  const wallet = await db.wallets.get(input.walletId);
  if (existing.kind === 'expense') {
    const allowOffBudget =
      input.allowOffBudgetWallet === true ||
      existing.linkedParentTransactionId !== null ||
      (wallet !== undefined && !wallet.isOnBudget && wallet.id === existing.walletId);
    validateExpenseWallet(wallet, { allowOffBudget });
  } else if (!wallet || wallet.deletedAt !== null) {
    throw new Error('Selected wallet is not available.');
  }

  const isSplit = input.isSplit ?? existing.isSplit;
  const note = input.note !== undefined ? cleanNote(input.note) : existing.note;
  const tags = input.tags !== undefined ? normalizeTags(input.tags) : existing.tags;

  if (isSplit) {
    const validatedLines = validateSplitLinesOrThrow(safeTotal, input.splits);
    const nextSplits = buildSplitRecords(existing.id, validatedLines, existingSplitById);
    const nextSplitIds = new Set(nextSplits.map((s) => s.id));
    const removedSplits = activeExistingSplits.filter((s) => !nextSplitIds.has(s.id));
    const deletedAtIso = new Date().toISOString();

    const headerDraft: Transaction = {
      ...existing,
      date: input.date,
      walletId: input.walletId,
      totalAmountPaisa: safeTotal,
      subCategoryId: null,
      isSplit: true,
      necessity: input.necessity ?? resolveSplitHeaderNecessity(validatedLines),
      tags,
      note,
    };

    const invariant = validateSplitGroup(headerDraft, nextSplits);
    if (!invariant.ok) {
      throw new Error(invariant.error ?? 'Split receipt validation failed.');
    }

    const ops: SyncedBatchWriteOp[] = [
      { table: 'transactions', record: headerDraft },
      ...nextSplits.map((s): SyncedBatchWriteOp => ({
        table: 'transactionSplits',
        record: s,
      })),
      ...removedSplits.map((s): SyncedBatchWriteOp => ({
        table: 'transactionSplits',
        record: { ...s, deletedAt: deletedAtIso },
      })),
    ];

    const written = await outbox.putSyncedRecordsBatch(ops);
    const savedHeader = written[0]?.record as Transaction;
    const savedSplits = written
      .slice(1, 1 + nextSplits.length)
      .map((item) => item.record as TransactionSplit);
    const removedSplitIds = removedSplits.map((s) => s.id);

    await runAfterSaveHooks(hooks, {
      transaction: savedHeader,
      splits: savedSplits,
      isNew: false,
      previousTransaction: existing,
    });
    return { transaction: savedHeader, splits: savedSplits, removedSplitIds };
  }

  // Non-split (including collapsing an existing split receipt cleanly to 1 line)
  const subCategoryId = (input.subCategoryId ?? existing.subCategoryId ?? '').trim();
  if (subCategoryId.length === 0) {
    throw new Error('Select a sub-category.');
  }
  const subCat = await db.categories.get(subCategoryId);
  if (!subCat || subCat.deletedAt !== null || subCat.parentId === null) {
    throw new Error('Selected sub-category is not available.');
  }

  const deletedAtIso = new Date().toISOString();
  const headerDraft: Transaction = {
    ...existing,
    date: input.date,
    walletId: input.walletId,
    totalAmountPaisa: safeTotal,
    subCategoryId,
    isSplit: false,
    necessity: input.necessity ?? existing.necessity,
    tags,
    note,
  };

  const ops: SyncedBatchWriteOp[] = [
    { table: 'transactions', record: headerDraft },
    ...activeExistingSplits.map((s): SyncedBatchWriteOp => ({
      table: 'transactionSplits',
      record: { ...s, deletedAt: deletedAtIso },
    })),
  ];

  const written = await outbox.putSyncedRecordsBatch(ops);
  const savedHeader = written[0]?.record as Transaction;
  const removedSplitIds = activeExistingSplits.map((s) => s.id);

  await runAfterSaveHooks(hooks, {
    transaction: savedHeader,
    splits: [],
    isNew: false,
    previousTransaction: existing,
  });
  return { transaction: savedHeader, splits: [], removedSplitIds };
}

function buildDeleteLabel(tx: Transaction, linkedFeeCount: number): string {
  if (tx.kind === 'transfer') {
    return linkedFeeCount > 0 ? 'Transfer & linked fee deleted' : 'Transfer deleted';
  }
  if (tx.isSplit) {
    return 'Split receipt deleted';
  }
  switch (tx.kind) {
    case 'income':
      return 'Income deleted';
    case 'balance_adjustment':
      return 'Adjustment deleted';
    case 'debt_movement':
      return 'Debt entry deleted';
    case 'expense':
      return 'Expense deleted';
  }
}

export async function softDeleteTransactionWithLinks(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  transactionId: string,
  hooks?: TransactionLifecycleHooks,
): Promise<UndoDeletePayload | null> {
  const existing = await db.transactions.get(transactionId);
  if (!existing || existing.deletedAt !== null) {
    return null;
  }

  const allHooks = mergeLifecycleHooks(hooks);
  for (const h of allHooks) {
    await h.onBeforeDelete?.(existing);
  }

  let payload: UndoDeletePayload;

  if (existing.kind === 'transfer') {
    const linkedFees = getLinkedFeeTransactions(await db.transactions.toArray(), existing.id);
    const linkedFeeIds = linkedFees.map((f) => f.id);
    const deletedIds = await softDeleteTransferWithFeeCascade(outbox, db, existing.id);
    if (deletedIds.length === 0) {
      return null;
    }
    payload = {
      transactionId: existing.id,
      kind: existing.kind,
      label: buildDeleteLabel(existing, linkedFeeIds.length),
      restorableRefs: deletedIds.map((id): SyncedRecordRef => ({ table: 'transactions', id })),
      linkedFeeIds,
    };
  } else if (existing.isSplit) {
    const activeSplits = (
      await db.transactionSplits.where('transactionId').equals(existing.id).toArray()
    ).filter((s) => s.deletedAt === null);
    const refs: SyncedRecordRef[] = [
      ...activeSplits.map((s): SyncedRecordRef => ({ table: 'transactionSplits', id: s.id })),
      { table: 'transactions', id: existing.id },
    ];
    await outbox.softDeleteSyncedRecordsBatch(refs);
    payload = {
      transactionId: existing.id,
      kind: existing.kind,
      label: buildDeleteLabel(existing, 0),
      restorableRefs: refs,
      hadTuitionLink: existing.tuitionStudentId,
      hadRecurringRuleId: existing.recurringRuleId,
    };
  } else if (existing.kind === 'debt_movement' && existing.sourceDebtEntryId !== null) {
    const linkedDebt = await db.debtEntries.get(existing.sourceDebtEntryId);
    const refs: SyncedRecordRef[] = [];
    if (linkedDebt !== undefined && linkedDebt.deletedAt === null) {
      const contact = await db.contacts.get(linkedDebt.contactId);
      if (contact !== undefined && contact.deletedAt === null) {
        const contactEntries = await db.debtEntries.where('contactId').equals(contact.id).toArray();
        assertDebtInvariant(contact, contactEntries, {
          mode: 'remove',
          entry: linkedDebt,
        });
      }
      refs.push({ table: 'debtEntries', id: linkedDebt.id });
    }
    refs.push({ table: 'transactions', id: existing.id });
    await outbox.softDeleteSyncedRecordsBatch(refs);
    payload = {
      transactionId: existing.id,
      kind: existing.kind,
      label: buildDeleteLabel(existing, 0),
      restorableRefs: refs,
      hadDebtEntryId: existing.sourceDebtEntryId,
    };
  } else {
    const deleted = await outbox.softDeleteSyncedRecord('transactions', existing.id);
    if (deleted === null) {
      return null;
    }
    payload = {
      transactionId: existing.id,
      kind: existing.kind,
      label: buildDeleteLabel(existing, 0),
      restorableRefs: [{ table: 'transactions', id: existing.id }],
      hadTuitionLink: existing.tuitionStudentId,
      hadRecurringRuleId: existing.recurringRuleId,
      hadDebtEntryId: existing.sourceDebtEntryId,
    };
  }

  for (const h of allHooks) {
    await h.onAfterDelete?.(payload);
  }
  return payload;
}

export async function restoreDeletedTransaction(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  payload: UndoDeletePayload,
  hooks?: TransactionLifecycleHooks,
): Promise<string[]> {
  let restoredIds: string[] = [];

  if (payload.kind === 'transfer') {
    restoredIds = await restoreTransferWithFeeCascade(
      outbox,
      db,
      payload.transactionId,
      payload.linkedFeeIds ?? [],
    );
  } else {
    // Re-validate debt invariants before restoring any deleted debt entry (e.g., if another
    // repayment happened inside the 5-second Undo window and would push balance < 0).
    for (const ref of payload.restorableRefs) {
      if (ref.table === 'debtEntries') {
        const debtEntry = await db.debtEntries.get(ref.id);
        if (debtEntry !== undefined && debtEntry.deletedAt !== null) {
          const contact = await db.contacts.get(debtEntry.contactId);
          if (contact !== undefined && contact.deletedAt === null) {
            const contactEntries = await db.debtEntries
              .where('contactId')
              .equals(contact.id)
              .toArray();
            assertDebtInvariant(contact, contactEntries, {
              mode: 'restore',
              entry: debtEntry,
            });
          }
        }
      }
    }

    const ops: SyncedBatchWriteOp[] = [];
    for (const ref of payload.restorableRefs) {
      if (ref.table === 'transactions') {
        const tx = await db.transactions.get(ref.id);
        if (tx !== undefined) {
          ops.push({ table: 'transactions', record: { ...tx, deletedAt: null } });
        }
      } else if (ref.table === 'transactionSplits') {
        const sp = await db.transactionSplits.get(ref.id);
        if (sp !== undefined) {
          ops.push({ table: 'transactionSplits', record: { ...sp, deletedAt: null } });
        }
      } else if (ref.table === 'debtEntries') {
        const de = await db.debtEntries.get(ref.id);
        if (de !== undefined) {
          ops.push({ table: 'debtEntries', record: { ...de, deletedAt: null } });
        }
      }
    }
    if (ops.length > 0) {
      const written = await outbox.putSyncedRecordsBatch(ops);
      restoredIds = written.map((w) => w.record.id);
    }
  }

  if (restoredIds.length > 0) {
    for (const h of mergeLifecycleHooks(hooks)) {
      await h.onAfterRestore?.(payload);
    }
  }
  return restoredIds;
}

/**
 * Upserts a partial patch onto the synced `appPreferences` singleton record.
 * Reused by `updatePresetAmounts`, Phase 7 PRD L157 toggle, and future settings.
 */
export async function upsertAppPreferences(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  patch: Partial<
    Omit<AppPreferences, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'deviceId' | 'syncSeq'>
  >,
): Promise<AppPreferences> {
  const existing = await db.appPreferences.get(APP_PREFERENCES_SINGLETON_ID);
  const nowIso = new Date().toISOString();
  const base =
    existing !== undefined && existing.deletedAt === null
      ? existing
      : createDefaultPreferences({
          deviceId: 'local',
          nowIso,
        });

  return outbox.putSyncedRecord('appPreferences', {
    ...base,
    ...patch,
    id: APP_PREFERENCES_SINGLETON_ID,
    deletedAt: null,
  });
}

export async function updatePresetAmounts(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  presetAmountsPaisa: readonly Paisa[],
): Promise<AppPreferences> {
  if (presetAmountsPaisa.length === 0) {
    throw new Error('Add at least one preset amount.');
  }
  if (presetAmountsPaisa.length > MAX_PRESET_CHIPS) {
    throw new Error(`You can configure up to ${String(MAX_PRESET_CHIPS)} preset chips.`);
  }
  const normalized: Paisa[] = [];
  const seen = new Set<Paisa>();
  for (const val of presetAmountsPaisa) {
    const safe = assertSafePaisa(val, 'Preset amount');
    if (safe <= 0) {
      throw new Error('Preset amounts must be greater than 0.');
    }
    if (!seen.has(safe)) {
      seen.add(safe);
      normalized.push(safe);
    }
  }

  return upsertAppPreferences(outbox, db, { presetAmountsPaisa: normalized });
}

/**
 * Computes Today's Running Total & Mini-Log entries for a pinned sub-category.
 * Splits contribute strictly their matching child split line amount (zero double-counting).
 */
export function getTodayEntriesForSubCategory(
  transactions: readonly Transaction[],
  splits: readonly TransactionSplit[],
  subCategoryId: string,
  todayLocalDate: LocalDate,
): TodaySubCategorySummary {
  const splitsByTxId = new Map<string, TransactionSplit[]>();
  for (const sp of splits) {
    if (sp.deletedAt !== null) {
      continue;
    }
    const list = splitsByTxId.get(sp.transactionId);
    if (list !== undefined) {
      list.push(sp);
    } else {
      splitsByTxId.set(sp.transactionId, [sp]);
    }
  }

  const entries: TodaySubCategoryEntry[] = [];
  for (const tx of transactions) {
    if (tx.deletedAt !== null || tx.kind !== 'expense' || tx.date !== todayLocalDate) {
      continue;
    }
    if (tx.isSplit) {
      const txSplits = splitsByTxId.get(tx.id);
      if (txSplits === undefined) {
        continue;
      }
      for (const sp of txSplits) {
        if (sp.subCategoryId !== subCategoryId) {
          continue;
        }
        entries.push({
          key: `${tx.id}:${sp.id}`,
          transactionId: tx.id,
          splitId: sp.id,
          isSplitLine: true,
          walletId: tx.walletId,
          amountPaisa: sp.amountPaisa,
          necessity: sp.necessity,
          note: sp.note ?? tx.note,
          tags: sp.tags.length > 0 ? sp.tags : tx.tags,
          occurredAt: tx.occurredAt,
          date: tx.date,
          linkedParentTransactionId: tx.linkedParentTransactionId,
        });
      }
    } else if (tx.subCategoryId === subCategoryId) {
      entries.push({
        key: tx.id,
        transactionId: tx.id,
        splitId: null,
        isSplitLine: false,
        walletId: tx.walletId,
        amountPaisa: tx.totalAmountPaisa,
        necessity: tx.necessity,
        note: tx.note,
        tags: tx.tags,
        occurredAt: tx.occurredAt,
        date: tx.date,
        linkedParentTransactionId: tx.linkedParentTransactionId,
      });
    }
  }

  entries.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.key.localeCompare(a.key));
  const totalPaisa = sumPaisa(entries.map((entry) => entry.amountPaisa));
  return { entries, totalPaisa };
}

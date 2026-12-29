import { isValidLocalDate, type LocalDate } from '../../../shared/calendar';
import { DEFAULT_NECESSITY } from '../../../shared/constants';
import { assertSafePaisa, subPaisa, sumPaisa, type Paisa } from '../../../shared/money';
import {
  normalizeTags,
  validateSplitGroup,
  type AppPreferences,
  type Category,
  type Transaction,
  type TransactionSplit,
  type Wallet,
} from '../../../shared/schema';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox, SyncedBatchWriteOp } from '../../sync/outbox';
import {
  mergeLifecycleHooks,
  type TransactionLifecycleHooks,
} from '../transactions/transaction-hooks';
import {
  upsertAppPreferences,
  type SplitLineInput,
  type TransactionMutationResult,
} from '../transactions/transaction-service';

export interface CreateIncomeInput {
  id?: string;
  walletId: string;
  totalAmountPaisa: Paisa;
  date: LocalDate;
  occurredAt?: string;
  subCategoryId?: string | null;
  tags?: readonly string[];
  note?: string | null;
  tuitionStudentId?: string | null;
  isSplit?: boolean;
  splits?: readonly SplitLineInput[];
}

function cleanNote(note: string | null | undefined): string | null {
  if (note === undefined || note === null) {
    return null;
  }
  const trimmed = note.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolves the default destination wallet for Income logging:
 * prefers active `isDefault && isOnBudget`, then any active `isDefault`,
 * then first active On-Budget wallet, then any active wallet.
 */
export function resolveDefaultIncomeWallet(wallets: readonly Wallet[]): Wallet | null {
  const active = wallets
    .filter((w) => w.deletedAt === null && !w.isArchived)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  return (
    active.find((w) => w.isDefault && w.isOnBudget) ??
    active.find((w) => w.isDefault) ??
    active.find((w) => w.isOnBudget) ??
    active[0] ??
    null
  );
}

/**
 * Picks the default active Income sub-category for tuition payments:
 * prefers `"Tuition"` (case-insensitive), falling back to the first active income sub-category.
 */
export function findDefaultTuitionSubCategory(categories: readonly Category[]): Category | null {
  const activeIncomeSubs = categories
    .filter(
      (c) => c.deletedAt === null && !c.isArchived && c.parentId !== null && c.role === 'income',
    )
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  return (
    activeIncomeSubs.find((c) => c.name.trim().toLowerCase() === 'tuition') ??
    activeIncomeSubs[0] ??
    null
  );
}

function validateIncomeSplitLines(
  totalAmountPaisa: Paisa,
  splits: readonly SplitLineInput[] | undefined,
): readonly SplitLineInput[] {
  if (splits === undefined || splits.length < 2) {
    throw new Error('Split income requires at least 2 lines.');
  }
  for (let i = 0; i < splits.length; i += 1) {
    const line = splits[i];
    if (line === undefined) continue;
    if (line.subCategoryId.trim().length === 0) {
      throw new Error(`Split line ${String(i + 1)} requires an income sub-category.`);
    }
    const amt = assertSafePaisa(line.amountPaisa, `Split line ${String(i + 1)} amount`);
    if (amt <= 0) {
      throw new Error(`Split line ${String(i + 1)} amount must be greater than 0.`);
    }
  }
  const sum = sumPaisa(splits.map((l) => l.amountPaisa));
  if (subPaisa(totalAmountPaisa, sum) !== 0) {
    throw new Error('Split lines must sum exactly to the total amount (Remaining must be ৳0).');
  }
  return splits;
}

/**
 * Creates a general or tuition-linked `income` transaction targeting ANY active wallet
 * (On-Budget or Off-Budget Savings/Investment). Direct Off-Budget deposits automatically
 * count in `TotalIncome_M`, `OffBudgetIncome_M`, and `SavedThisMonth_M` via Phase 3.
 */
export async function createIncomeTransaction(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: CreateIncomeInput,
  hooks?: TransactionLifecycleHooks,
): Promise<TransactionMutationResult> {
  if (!isValidLocalDate(input.date)) {
    throw new Error('Income date must be a valid YYYY-MM-DD date.');
  }
  const safeTotal = assertSafePaisa(input.totalAmountPaisa, 'Income amount');
  if (safeTotal <= 0) {
    throw new Error('Income amount must be greater than 0.');
  }

  const wallet = await db.wallets.get(input.walletId);
  if (wallet === undefined || wallet.deletedAt !== null) {
    throw new Error('Selected destination wallet is not available.');
  }

  const tuitionStudentId = input.tuitionStudentId ?? null;
  if (tuitionStudentId !== null) {
    const student = await db.tuitionStudents.get(tuitionStudentId);
    if (student === undefined || student.deletedAt !== null) {
      throw new Error('Selected tuition student was not found.');
    }
  }

  const txId = input.id ?? crypto.randomUUID();
  const occurredAt = input.occurredAt ?? new Date().toISOString();
  const tags = normalizeTags(input.tags ?? []);
  const note = cleanNote(input.note);
  const isSplit = input.isSplit === true;

  if (isSplit) {
    const validatedLines = validateIncomeSplitLines(safeTotal, input.splits);
    const splitRecords: TransactionSplit[] = validatedLines.map((line) => ({
      id: line.id ?? crypto.randomUUID(),
      createdAt: occurredAt,
      updatedAt: occurredAt,
      deletedAt: null,
      deviceId: 'local',
      syncSeq: 0,
      transactionId: txId,
      subCategoryId: line.subCategoryId,
      amountPaisa: line.amountPaisa,
      necessity: line.necessity ?? DEFAULT_NECESSITY,
      tags: normalizeTags(line.tags ?? []),
      note: cleanNote(line.note),
    }));

    const headerDraft: Transaction = {
      id: txId,
      createdAt: occurredAt,
      updatedAt: occurredAt,
      deletedAt: null,
      deviceId: 'local',
      syncSeq: 0,
      kind: 'income',
      date: input.date,
      occurredAt,
      totalAmountPaisa: safeTotal,
      walletId: wallet.id,
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: null,
      isSplit: true,
      necessity: DEFAULT_NECESSITY,
      tags,
      note,
      tuitionStudentId,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    };

    const invariant = validateSplitGroup(headerDraft, splitRecords);
    if (!invariant.ok) {
      throw new Error(invariant.error ?? 'Split income validation failed.');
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

    for (const h of mergeLifecycleHooks(hooks)) {
      await h.onAfterSave?.({ transaction: savedHeader, splits: savedSplits, isNew: true });
    }
    return { transaction: savedHeader, splits: savedSplits, removedSplitIds: [] };
  }

  const subCategoryId = (input.subCategoryId ?? '').trim();
  if (subCategoryId.length === 0) {
    throw new Error('Select an income sub-category.');
  }
  const subCat = await db.categories.get(subCategoryId);
  if (
    subCat === undefined ||
    subCat.deletedAt !== null ||
    subCat.parentId === null ||
    subCat.role !== 'income'
  ) {
    throw new Error('Selected income sub-category is not available.');
  }

  const saved = await outbox.putSyncedRecord('transactions', {
    id: txId,
    kind: 'income',
    date: input.date,
    occurredAt,
    totalAmountPaisa: safeTotal,
    walletId: wallet.id,
    targetWalletId: null,
    linkedParentTransactionId: null,
    subCategoryId,
    isSplit: false,
    necessity: DEFAULT_NECESSITY,
    tags,
    note,
    tuitionStudentId,
    recurringRuleId: null,
    recurringCycleKey: null,
    sourceDebtEntryId: null,
  });

  for (const h of mergeLifecycleHooks(hooks)) {
    await h.onAfterSave?.({ transaction: saved, splits: [], isNew: true });
  }
  return { transaction: saved, splits: [], removedSplitIds: [] };
}

/**
 * Persists PRD L157 setting: whether direct receivable repayments deposited straight
 * into Off-Budget Savings/Investments count toward `NetSavings_M`.
 */
export async function updateIncludeDirectRepaymentsInMonthlySavings(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  enabled: boolean,
): Promise<AppPreferences> {
  return upsertAppPreferences(outbox, db, {
    includeDirectRepaymentsInMonthlySavings: enabled,
  });
}

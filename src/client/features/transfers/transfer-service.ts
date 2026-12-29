import { isValidLocalDate, type LocalDate } from '../../../shared/calendar';
import { addPaisa, assertSafePaisa, subPaisa, type Paisa } from '../../../shared/money';
import type { Category, Transaction, Wallet } from '../../../shared/schema';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox, SyncedBatchWriteOp, SyncedRecordRef } from '../../sync/outbox';

export type TransferDirectionKind =
  | 'on_to_on'
  | 'on_to_off_savings'
  | 'on_to_off_investment'
  | 'on_to_off_other'
  | 'off_savings_to_on'
  | 'off_investment_to_on'
  | 'off_other_to_on'
  | 'off_to_off_internal_wealth'
  | 'off_to_off_to_wealth'
  | 'off_to_off_from_wealth'
  | 'off_to_off_other';

export interface TransferImpactPreviewInput {
  sourceWallet: Pick<Wallet, 'isOnBudget' | 'containerType'>;
  targetWallet: Pick<Wallet, 'isOnBudget' | 'containerType'>;
  amountPaisa: Paisa;
  feeAmountPaisa?: Paisa;
  feeWallet?: Pick<Wallet, 'isOnBudget' | 'containerType'>;
}

export interface TransferImpactPreview {
  direction: TransferDirectionKind;
  directionLabel: string;
  onBudgetDeltaPaisa: Paisa;
  liquidSavingsDeltaPaisa: Paisa;
  investmentsDeltaPaisa: Paisa;
  monthlySavingsDeltaPaisa: Paisa;
  totalWealthDeltaPaisa: Paisa;
  feeImpactsOnBudgetExpense: boolean;
  feeImpactsMonthlySavings: boolean;
}

export interface TransferFeeInput {
  amountPaisa: Paisa;
  subCategoryId: string;
  wallet?: Pick<Wallet, 'id' | 'isOnBudget' | 'containerType'>;
  note?: string | null;
}

export interface CreateTransferInput {
  transferId?: string;
  feeTransactionId?: string;
  sourceWallet: Pick<Wallet, 'id' | 'isOnBudget' | 'containerType'>;
  targetWallet: Pick<Wallet, 'id' | 'isOnBudget' | 'containerType'>;
  amountPaisa: Paisa;
  date: LocalDate;
  occurredAt?: string;
  note?: string | null;
  fee?: TransferFeeInput | null;
}

export interface UpdateTransferInput {
  transferId: string;
  feeTransactionId?: string;
  sourceWallet: Pick<Wallet, 'id' | 'isOnBudget' | 'containerType'>;
  targetWallet: Pick<Wallet, 'id' | 'isOnBudget' | 'containerType'>;
  amountPaisa: Paisa;
  date: LocalDate;
  note?: string | null;
  fee?: TransferFeeInput | null;
}

export interface TransferMutationResult {
  transfer: Transaction;
  feeTransaction: Transaction | null;
  removedFeeIds: string[];
}

function getWealthKind(
  wallet: Pick<Wallet, 'isOnBudget' | 'containerType'>,
): 'savings' | 'investment' | null {
  if (wallet.isOnBudget) {
    return null;
  }
  return wallet.containerType === 'savings' || wallet.containerType === 'investment'
    ? wallet.containerType
    : null;
}

/**
 * Pure transfer matrix impact preview matching Phase 3 `ledger-and-balances.ts`
 * exactly — including Savings vs. Investment separation and optional transfer fees.
 */
export function computeTransferImpactPreview(
  input: TransferImpactPreviewInput,
): TransferImpactPreview {
  const amount = Math.max(0, assertSafePaisa(input.amountPaisa, 'Transfer amount'));
  const feeAmount =
    input.feeAmountPaisa !== undefined
      ? Math.max(0, assertSafePaisa(input.feeAmountPaisa, 'Transfer fee'))
      : 0;
  const feeWallet = input.feeWallet ?? input.sourceWallet;

  let direction: TransferDirectionKind;
  let directionLabel: string;
  let onBudgetDeltaPaisa = 0;
  let liquidSavingsDeltaPaisa = 0;
  let investmentsDeltaPaisa = 0;
  let monthlySavingsDeltaPaisa = 0;
  let totalWealthDeltaPaisa = 0;

  const srcWealth = getWealthKind(input.sourceWallet);
  const dstWealth = getWealthKind(input.targetWallet);

  if (input.sourceWallet.isOnBudget && input.targetWallet.isOnBudget) {
    direction = 'on_to_on';
    directionLabel = 'On-Budget → On-Budget';
  } else if (input.sourceWallet.isOnBudget && !input.targetWallet.isOnBudget) {
    onBudgetDeltaPaisa = -amount;
    if (dstWealth === 'savings') {
      direction = 'on_to_off_savings';
      directionLabel = 'On-Budget → Liquid Savings';
      liquidSavingsDeltaPaisa = amount;
      monthlySavingsDeltaPaisa = amount;
      totalWealthDeltaPaisa = amount;
    } else if (dstWealth === 'investment') {
      direction = 'on_to_off_investment';
      directionLabel = 'On-Budget → Investment';
      investmentsDeltaPaisa = amount;
      monthlySavingsDeltaPaisa = amount;
      totalWealthDeltaPaisa = amount;
    } else {
      direction = 'on_to_off_other';
      directionLabel = 'On-Budget → Off-Budget';
    }
  } else if (!input.sourceWallet.isOnBudget && input.targetWallet.isOnBudget) {
    onBudgetDeltaPaisa = amount;
    if (srcWealth === 'savings') {
      direction = 'off_savings_to_on';
      directionLabel = 'Liquid Savings → On-Budget';
      liquidSavingsDeltaPaisa = -amount;
      monthlySavingsDeltaPaisa = -amount;
      totalWealthDeltaPaisa = -amount;
    } else if (srcWealth === 'investment') {
      direction = 'off_investment_to_on';
      directionLabel = 'Investment → On-Budget';
      investmentsDeltaPaisa = -amount;
      monthlySavingsDeltaPaisa = -amount;
      totalWealthDeltaPaisa = -amount;
    } else {
      direction = 'off_other_to_on';
      directionLabel = 'Off-Budget → On-Budget';
    }
  } else {
    // Off-Budget -> Off-Budget
    if (srcWealth !== null && dstWealth !== null) {
      direction = 'off_to_off_internal_wealth';
      directionLabel =
        srcWealth === dstWealth
          ? `Off-Budget (${srcWealth === 'savings' ? 'Savings' : 'Investment'}) → Same Type`
          : srcWealth === 'savings'
            ? 'Liquid Savings → Investment'
            : 'Investment → Liquid Savings';
      if (srcWealth === 'savings') {
        liquidSavingsDeltaPaisa = subPaisa(liquidSavingsDeltaPaisa, amount);
      } else {
        investmentsDeltaPaisa = subPaisa(investmentsDeltaPaisa, amount);
      }
      if (dstWealth === 'savings') {
        liquidSavingsDeltaPaisa = addPaisa(liquidSavingsDeltaPaisa, amount);
      } else {
        investmentsDeltaPaisa = addPaisa(investmentsDeltaPaisa, amount);
      }
    } else if (srcWealth === null && dstWealth !== null) {
      direction = 'off_to_off_to_wealth';
      directionLabel = `Off-Budget → ${dstWealth === 'savings' ? 'Liquid Savings' : 'Investment'}`;
      if (dstWealth === 'savings') {
        liquidSavingsDeltaPaisa = amount;
      } else {
        investmentsDeltaPaisa = amount;
      }
      monthlySavingsDeltaPaisa = amount;
      totalWealthDeltaPaisa = amount;
    } else if (srcWealth !== null && dstWealth === null) {
      direction = 'off_to_off_from_wealth';
      directionLabel = `${srcWealth === 'savings' ? 'Liquid Savings' : 'Investment'} → Off-Budget`;
      if (srcWealth === 'savings') {
        liquidSavingsDeltaPaisa = -amount;
      } else {
        investmentsDeltaPaisa = -amount;
      }
      monthlySavingsDeltaPaisa = -amount;
      totalWealthDeltaPaisa = -amount;
    } else {
      direction = 'off_to_off_other';
      directionLabel = 'Off-Budget → Off-Budget';
    }
  }

  let feeImpactsOnBudgetExpense = false;
  let feeImpactsMonthlySavings = false;

  if (feeAmount > 0) {
    if (feeWallet.isOnBudget) {
      onBudgetDeltaPaisa = subPaisa(onBudgetDeltaPaisa, feeAmount);
      feeImpactsOnBudgetExpense = true;
    } else {
      const feeWealth = getWealthKind(feeWallet);
      if (feeWealth !== null) {
        if (feeWealth === 'savings') {
          liquidSavingsDeltaPaisa = subPaisa(liquidSavingsDeltaPaisa, feeAmount);
        } else {
          investmentsDeltaPaisa = subPaisa(investmentsDeltaPaisa, feeAmount);
        }
        monthlySavingsDeltaPaisa = subPaisa(monthlySavingsDeltaPaisa, feeAmount);
        totalWealthDeltaPaisa = subPaisa(totalWealthDeltaPaisa, feeAmount);
        feeImpactsMonthlySavings = true;
      }
    }
  }

  return {
    direction,
    directionLabel,
    onBudgetDeltaPaisa,
    liquidSavingsDeltaPaisa,
    investmentsDeltaPaisa,
    monthlySavingsDeltaPaisa,
    totalWealthDeltaPaisa,
    feeImpactsOnBudgetExpense,
    feeImpactsMonthlySavings,
  };
}

export function findDefaultFeeSubCategory(categories: readonly Category[]): Category | null {
  const activeExpenseSubs = categories.filter(
    (c) => c.deletedAt === null && !c.isArchived && c.parentId !== null && c.role === 'expense',
  );
  const exact = activeExpenseSubs.find((c) => c.name.trim().toLowerCase() === 'fees/charges');
  if (exact) {
    return exact;
  }
  const fuzzy = activeExpenseSubs.find((c) => /fee|charge/i.test(c.name));
  return fuzzy ?? activeExpenseSubs[0] ?? null;
}

export function getLinkedFeeTransactions(
  transactions: readonly Transaction[],
  transferId: string,
): Transaction[] {
  return transactions.filter(
    (tx) => tx.deletedAt === null && tx.linkedParentTransactionId === transferId,
  );
}

function validateTransferCore(
  sourceWalletId: string,
  targetWalletId: string,
  amountPaisa: Paisa,
  date: LocalDate,
  fee: TransferFeeInput | null | undefined,
): void {
  if (sourceWalletId === targetWalletId) {
    throw new Error('Source and target wallets must be different.');
  }
  const safeAmount = assertSafePaisa(amountPaisa, 'Transfer amount');
  if (safeAmount <= 0) {
    throw new Error('Transfer amount must be greater than 0.');
  }
  if (!isValidLocalDate(date)) {
    throw new Error('Transfer date must be a valid YYYY-MM-DD date.');
  }
  if (fee !== undefined && fee !== null) {
    const safeFee = assertSafePaisa(fee.amountPaisa, 'Transfer fee');
    if (safeFee < 0) {
      throw new Error('Transfer fee cannot be negative.');
    }
    if (safeFee > 0 && fee.subCategoryId.trim().length === 0) {
      throw new Error('Select an expense sub-category for the transfer fee.');
    }
  }
}

export async function createTransferWithOptionalFee(
  outbox: SyncOutbox,
  input: CreateTransferInput,
): Promise<TransferMutationResult> {
  validateTransferCore(
    input.sourceWallet.id,
    input.targetWallet.id,
    input.amountPaisa,
    input.date,
    input.fee,
  );

  const occurredAt = input.occurredAt ?? new Date().toISOString();
  const transferId = input.transferId ?? crypto.randomUUID();
  const noteText =
    input.note !== undefined && input.note !== null ? input.note.trim() || null : null;

  const ops: SyncedBatchWriteOp[] = [
    {
      table: 'transactions',
      record: {
        id: transferId,
        kind: 'transfer',
        date: input.date,
        occurredAt,
        totalAmountPaisa: input.amountPaisa,
        walletId: input.sourceWallet.id,
        targetWalletId: input.targetWallet.id,
        linkedParentTransactionId: null,
        subCategoryId: null,
        isSplit: false,
        necessity: 'essential',
        tags: [],
        note: noteText,
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
    },
  ];

  const hasFee = input.fee !== undefined && input.fee !== null && input.fee.amountPaisa > 0;
  if (hasFee && input.fee) {
    const feeWallet = input.fee.wallet ?? input.sourceWallet;
    const feeNote =
      input.fee.note !== undefined && input.fee.note !== null && input.fee.note.trim().length > 0
        ? input.fee.note.trim()
        : noteText !== null
          ? `Transfer fee — ${noteText}`
          : 'Transfer fee';

    ops.push({
      table: 'transactions',
      record: {
        id: input.feeTransactionId ?? crypto.randomUUID(),
        kind: 'expense',
        date: input.date,
        occurredAt,
        totalAmountPaisa: input.fee.amountPaisa,
        walletId: feeWallet.id,
        targetWalletId: null,
        linkedParentTransactionId: transferId,
        subCategoryId: input.fee.subCategoryId,
        isSplit: false,
        necessity: 'essential',
        tags: [],
        note: feeNote,
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
    });
  }

  const written = await outbox.putSyncedRecordsBatch(ops);
  return {
    transfer: written[0]?.record as Transaction,
    feeTransaction: hasFee ? ((written[1]?.record as Transaction | undefined) ?? null) : null,
    removedFeeIds: [],
  };
}

export async function updateTransferWithOptionalFee(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: UpdateTransferInput,
): Promise<TransferMutationResult> {
  validateTransferCore(
    input.sourceWallet.id,
    input.targetWallet.id,
    input.amountPaisa,
    input.date,
    input.fee,
  );

  const existing = await db.transactions.get(input.transferId);
  if (!existing || existing.deletedAt !== null || existing.kind !== 'transfer') {
    throw new Error('Transfer transaction not found.');
  }

  const allTxs = await db.transactions.toArray();
  const existingFees = getLinkedFeeTransactions(allTxs, existing.id);
  const noteText =
    input.note !== undefined
      ? input.note !== null
        ? input.note.trim() || null
        : null
      : existing.note;

  const ops: SyncedBatchWriteOp[] = [
    {
      table: 'transactions',
      record: {
        ...existing,
        date: input.date,
        totalAmountPaisa: input.amountPaisa,
        walletId: input.sourceWallet.id,
        targetWalletId: input.targetWallet.id,
        note: noteText,
      },
    },
  ];

  const hasFee = input.fee !== undefined && input.fee !== null && input.fee.amountPaisa > 0;
  const removedFeeIds: string[] = [];
  let feeOpIndex: number | null = null;

  if (hasFee && input.fee) {
    const feeWallet = input.fee.wallet ?? input.sourceWallet;
    const primaryFee = existingFees[0];
    const feeNote =
      input.fee.note !== undefined
        ? input.fee.note !== null
          ? input.fee.note.trim() || null
          : null
        : (primaryFee?.note ?? (noteText !== null ? `Transfer fee — ${noteText}` : 'Transfer fee'));

    feeOpIndex = ops.length;
    if (primaryFee) {
      ops.push({
        table: 'transactions',
        record: {
          ...primaryFee,
          date: input.date,
          totalAmountPaisa: input.fee.amountPaisa,
          walletId: feeWallet.id,
          subCategoryId: input.fee.subCategoryId,
          note: feeNote,
        },
      });
      // Clean up any unexpected extra duplicate linked fees atomically.
      for (let i = 1; i < existingFees.length; i += 1) {
        const extra = existingFees[i];
        if (extra) {
          removedFeeIds.push(extra.id);
          ops.push({
            table: 'transactions',
            record: { ...extra, deletedAt: new Date().toISOString() },
          });
        }
      }
    } else {
      ops.push({
        table: 'transactions',
        record: {
          id: input.feeTransactionId ?? crypto.randomUUID(),
          kind: 'expense',
          date: input.date,
          occurredAt: existing.occurredAt,
          totalAmountPaisa: input.fee.amountPaisa,
          walletId: feeWallet.id,
          targetWalletId: null,
          linkedParentTransactionId: existing.id,
          subCategoryId: input.fee.subCategoryId,
          isSplit: false,
          necessity: 'essential',
          tags: [],
          note: feeNote,
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      });
    }
  } else {
    const deletedAtIso = new Date().toISOString();
    for (const oldFee of existingFees) {
      removedFeeIds.push(oldFee.id);
      ops.push({
        table: 'transactions',
        record: { ...oldFee, deletedAt: deletedAtIso },
      });
    }
  }

  const written = await outbox.putSyncedRecordsBatch(ops);
  return {
    transfer: written[0]?.record as Transaction,
    feeTransaction:
      feeOpIndex !== null
        ? ((written[feeOpIndex]?.record as Transaction | undefined) ?? null)
        : null,
    removedFeeIds,
  };
}

export async function softDeleteTransferWithFeeCascade(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  transferId: string,
): Promise<string[]> {
  const existing = await db.transactions.get(transferId);
  if (!existing || existing.deletedAt !== null || existing.kind !== 'transfer') {
    return [];
  }
  const linkedFees = getLinkedFeeTransactions(await db.transactions.toArray(), transferId);
  const refs: SyncedRecordRef[] = [
    ...linkedFees.map((f): SyncedRecordRef => ({ table: 'transactions', id: f.id })),
    { table: 'transactions', id: transferId },
  ];
  await outbox.softDeleteSyncedRecordsBatch(refs);
  return refs.map((r) => r.id);
}

/**
 * Atomic restore hook for Phase 6's 5-second Undo Toast & Phase 11's 30-day Trash.
 */
export async function restoreTransferWithFeeCascade(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  transferId: string,
  feeIds: readonly string[],
): Promise<string[]> {
  const transfer = await db.transactions.get(transferId);
  if (!transfer || transfer.kind !== 'transfer') {
    return [];
  }

  const ops: SyncedBatchWriteOp[] = [
    { table: 'transactions', record: { ...transfer, deletedAt: null } },
  ];
  for (const feeId of feeIds) {
    if (feeId.length === 0) {
      continue;
    }
    const fee = await db.transactions.get(feeId);
    if (fee && fee.linkedParentTransactionId === transferId) {
      ops.push({ table: 'transactions', record: { ...fee, deletedAt: null } });
    }
  }
  const written = await outbox.putSyncedRecordsBatch(ops);
  return written.map((w) => w.record.id);
}

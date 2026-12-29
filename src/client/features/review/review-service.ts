import {
  computeMonthlyCashflowAndSavings,
  computeWalletBalances,
} from '../../../shared/accounting/ledger-and-balances';
import { computeSafeToSpend } from '../../../shared/accounting/recurring-and-safe-to-spend';
import type {
  AccountingSnapshot,
  MonthlySpendingLimitSummary,
  OverdueBillItem,
  WalletBalance,
} from '../../../shared/accounting/types';
import {
  compareMonthKeys,
  isValidMonthKey,
  prevMonth,
  type LocalDate,
  type MonthKey,
} from '../../../shared/calendar';
import { APP_PREFERENCES_SINGLETON_ID } from '../../../shared/constants';
import type { Paisa } from '../../../shared/money';
import type { AppPreferences, MonthlyGoal, Wallet } from '../../../shared/schema';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox } from '../../sync/outbox';
import { computeGoalAlertsViewModel, upsertMonthlyGoal } from '../goals/goals-service';
import { upsertAppPreferences } from '../transactions/transaction-service';
import {
  createTransferWithOptionalFee,
  type TransferMutationResult,
} from '../transfers/transfer-service';
import { computePendingTuitionItems, type PendingTuitionItem } from '../tuition/tuition-service';

export interface ReviewRitualState {
  monthKey: MonthKey;
  prevMonthKey: MonthKey;
  defaultSweepDate: LocalDate;
  totalRolloverPaisa: Paisa;
  leftoverOnBudgetWallets: WalletBalance[];
  savingsDestinationWallets: Wallet[];
  currentLimit: MonthlySpendingLimitSummary;
  prevLimit: MonthlySpendingLimitSummary;
  needsNeutralization: boolean;
  canEditNeutralization: boolean;
  unpaidPriorBills: readonly OverdueBillItem[];
  pendingPriorTuitions: readonly PendingTuitionItem[];
}

export interface SweepLeftoverInput {
  sourceWalletId: string;
  targetWalletId: string;
  amountPaisa: Paisa;
  /** Defaults to todayLocalDate inside the new month (caller passes explicitly). */
  date: LocalDate;
  note?: string | null;
}

export function shouldShowReviewRitualCard(input: {
  currentMonthKey: MonthKey;
  viewedMonthKey: MonthKey;
  hasWallets: boolean;
  earliestMonthKey?: MonthKey | null;
  goal: MonthlyGoal | null;
  dismissedReviewMonths: readonly MonthKey[];
}): boolean {
  if (!input.hasWallets) {
    return false;
  }
  if (input.viewedMonthKey !== input.currentMonthKey) {
    return false;
  }
  // Never auto-show in the user's very first month right after Onboarding (no prior month yet).
  if (
    input.earliestMonthKey !== undefined &&
    input.earliestMonthKey !== null &&
    compareMonthKeys(input.earliestMonthKey, input.currentMonthKey) >= 0
  ) {
    return false;
  }
  if (input.goal?.reviewCompletedAt !== null && input.goal?.reviewCompletedAt !== undefined) {
    return false;
  }
  return !input.dismissedReviewMonths.includes(input.currentMonthKey);
}

/**
 * Pure builder for the 3-step Month-End / Month-Start Review Ritual.
 * Strictly delegates every figure to Phase 3 accounting functions and Phase 7 tuition helper.
 */
export function buildReviewRitualState(
  snapshot: AccountingSnapshot,
  monthKey: MonthKey,
  todayLocalDate: LocalDate,
): ReviewRitualState {
  const prevMonthKey = prevMonth(monthKey);
  const cashflow = computeMonthlyCashflowAndSavings(snapshot, monthKey);
  const prevWalletBalances = computeWalletBalances(snapshot, {
    kind: 'month',
    monthKey: prevMonthKey,
  });
  // Include archived On-Budget wallets carrying a non-zero balance so rows sum to totalRolloverPaisa.
  const leftoverOnBudgetWallets = prevWalletBalances.filter(
    (wb) => wb.isOnBudget && (!wb.isArchived || wb.balancePaisa !== 0),
  );
  const savingsDestinationWallets = snapshot.wallets
    .filter(
      (w) =>
        w.deletedAt === null &&
        !w.isArchived &&
        !w.isOnBudget &&
        (w.containerType === 'savings' || w.containerType === 'investment'),
    )
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  const goalsVm = computeGoalAlertsViewModel(snapshot, monthKey, todayLocalDate);
  const safeToSpend = computeSafeToSpend(snapshot, monthKey, cashflow.closingOnBudgetBalancePaisa);
  const pendingTuition = computePendingTuitionItems(snapshot, prevMonthKey, todayLocalDate);

  return {
    monthKey,
    prevMonthKey,
    // Always default Step 1 sweep into the new month so closed prior month stays untouched.
    defaultSweepDate: todayLocalDate,
    totalRolloverPaisa: cashflow.openingRolloverPaisa,
    leftoverOnBudgetWallets,
    savingsDestinationWallets,
    currentLimit: goalsVm.currentLimit,
    prevLimit: goalsVm.prevLimit,
    needsNeutralization: goalsVm.needsNeutralization,
    canEditNeutralization: goalsVm.canEditNeutralization,
    unpaidPriorBills: safeToSpend.overduePriorMonthBills,
    pendingPriorTuitions: pendingTuition.items,
  };
}

export async function dismissReviewRitualForMonth(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  monthKey: MonthKey,
): Promise<AppPreferences> {
  if (!isValidMonthKey(monthKey)) {
    throw new Error('Month key must be a valid YYYY-MM value.');
  }
  const existing = await db.appPreferences.get(APP_PREFERENCES_SINGLETON_ID);
  const currentList =
    existing !== undefined && existing.deletedAt === null ? existing.dismissedReviewMonths : [];
  if (currentList.includes(monthKey)) {
    return upsertAppPreferences(outbox, db, { dismissedReviewMonths: currentList });
  }
  return upsertAppPreferences(outbox, db, {
    dismissedReviewMonths: [...currentList, monthKey].sort(),
  });
}

export async function completeReviewRitualForMonth(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  monthKey: MonthKey,
): Promise<MonthlyGoal> {
  return upsertMonthlyGoal(outbox, db, monthKey, {
    reviewCompletedAt: new Date().toISOString(),
  });
}

/**
 * Sweeps leftover On-Budget cash to an Off-Budget Savings/Investment wallet by
 * reusing Phase 5's `createTransferWithOptionalFee` contract verbatim.
 */
export async function sweepLeftoverToSavings(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: SweepLeftoverInput,
): Promise<TransferMutationResult> {
  const [sourceWallet, targetWallet] = await Promise.all([
    db.wallets.get(input.sourceWalletId),
    db.wallets.get(input.targetWalletId),
  ]);
  if (sourceWallet === undefined || sourceWallet.deletedAt !== null || sourceWallet.isArchived) {
    throw new Error('Select an active On-Budget source wallet to sweep from.');
  }
  if (targetWallet === undefined || targetWallet.deletedAt !== null || targetWallet.isArchived) {
    throw new Error('Select an active Savings or Investment destination wallet.');
  }
  if (!sourceWallet.isOnBudget || targetWallet.isOnBudget) {
    throw new Error(
      'Sweep transfers must move funds from an On-Budget wallet to an Off-Budget wallet.',
    );
  }
  return createTransferWithOptionalFee(outbox, {
    sourceWallet,
    targetWallet,
    amountPaisa: input.amountPaisa,
    date: input.date,
    note: input.note ?? 'Month-start leftover sweep',
  });
}

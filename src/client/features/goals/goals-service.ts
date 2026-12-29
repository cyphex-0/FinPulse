import { computeMonthlyCashflowAndSavings } from '../../../shared/accounting/ledger-and-balances';
import { computeSpendingLimitsAndStreaks } from '../../../shared/accounting/limits-and-streaks';
import { percentRatio } from '../../../shared/accounting/normalize';
import type {
  AccountingSnapshot,
  BudgetStreaksSummary,
  MonthlySpendingLimitSummary,
  OverspendBadgeDescriptor,
} from '../../../shared/accounting/types';
import {
  isValidMonthKey,
  prevMonth,
  type LocalDate,
  type MonthKey,
} from '../../../shared/calendar';
import { assertSafePaisa, type Paisa } from '../../../shared/money';
import type { MonthlyGoal } from '../../../shared/schema';
import type { FinPulseDatabase } from '../../db';
import { formatMonthLabel } from '../../month/month-state';
import type { SyncOutbox } from '../../sync/outbox';

export interface MonthlyGoalPatch {
  baseSpendingLimitPaisa?: Paisa | null;
  savingsTargetPaisa?: Paisa | null;
  neutralizationMode?: MonthlyGoal['neutralizationMode'];
  manualPartialNeutralizePaisa?: Paisa | null;
  reviewCompletedAt?: string | null;
}

export type NeutralizationDecision =
  | { mode: 'full' }
  | { mode: 'partial'; manualPartialNeutralizePaisa: Paisa }
  | { mode: 'fresh_start' };

export interface GoalAlertsViewModel {
  monthKey: MonthKey;
  prevMonthKey: MonthKey;
  currentLimit: MonthlySpendingLimitSummary;
  prevLimit: MonthlySpendingLimitSummary;
  streaks: BudgetStreaksSummary;
  netSavingsPaisa: Paisa;
  savingsUsagePercent: number | null;
  savedThisMonthPaisa: Paisa;
  withdrawnThisMonthPaisa: Paisa;
  needsNeutralization: boolean;
  canEditNeutralization: boolean;
}

export function shouldPromptNeutralization(
  prevLimit: MonthlySpendingLimitSummary,
  currentLimit: MonthlySpendingLimitSummary,
): boolean {
  return (
    prevLimit.rawOverspendPaisa > 0 &&
    currentLimit.baseSpendingLimitPaisa !== null &&
    currentLimit.neutralizationMode === 'none'
  );
}

/**
 * Computes the complete Module 7 view model strictly from Phase 3's pure engine.
 * Never embeds pre-formatted currency strings so Privacy Mask stays intact in UI.
 */
export function computeGoalAlertsViewModel(
  snapshot: AccountingSnapshot,
  monthKey: MonthKey,
  todayLocalDate: LocalDate,
): GoalAlertsViewModel {
  const prevMonthKey = prevMonth(monthKey);
  const currentResult = computeSpendingLimitsAndStreaks(snapshot, monthKey, { todayLocalDate });
  const prevResult = computeSpendingLimitsAndStreaks(snapshot, prevMonthKey, { todayLocalDate });
  const cashflow = computeMonthlyCashflowAndSavings(snapshot, monthKey);

  const needsNeutralization = shouldPromptNeutralization(
    prevResult.currentLimit,
    currentResult.currentLimit,
  );
  const canEditNeutralization =
    prevResult.currentLimit.rawOverspendPaisa > 0 &&
    currentResult.currentLimit.baseSpendingLimitPaisa !== null;

  const savingsTargetPaisa = currentResult.currentLimit.savingsTargetPaisa;
  const savingsUsagePercent =
    savingsTargetPaisa !== null && savingsTargetPaisa > 0
      ? percentRatio(BigInt(cashflow.savings.netSavingsPaisa), BigInt(savingsTargetPaisa))
      : null;

  return {
    monthKey,
    prevMonthKey,
    currentLimit: currentResult.currentLimit,
    prevLimit: prevResult.currentLimit,
    streaks: currentResult.streaks,
    netSavingsPaisa: cashflow.savings.netSavingsPaisa,
    savingsUsagePercent,
    savedThisMonthPaisa: cashflow.savings.savedThisMonthPaisa,
    withdrawnThisMonthPaisa: cashflow.savings.withdrawnThisMonthPaisa,
    needsNeutralization,
    canEditNeutralization,
  };
}

/**
 * Shared 12-table IndexedDB snapshot loader for non-React service calls & tests.
 */
export async function loadAccountingSnapshotFromDb(
  db: FinPulseDatabase,
): Promise<AccountingSnapshot> {
  const [
    wallets,
    categories,
    transactions,
    transactionSplits,
    recurringRules,
    recurringOccurrences,
    tuitionStudents,
    contacts,
    debtEntries,
    monthlyGoals,
    savingsGoals,
    categoryReallocations,
  ] = await Promise.all([
    db.wallets.toArray(),
    db.categories.toArray(),
    db.transactions.toArray(),
    db.transactionSplits.toArray(),
    db.recurringRules.toArray(),
    db.recurringOccurrences.toArray(),
    db.tuitionStudents.toArray(),
    db.contacts.toArray(),
    db.debtEntries.toArray(),
    db.monthlyGoals.toArray(),
    db.savingsGoals.toArray(),
    db.categoryReallocations.toArray(),
  ]);
  return {
    wallets,
    categories,
    transactions,
    transactionSplits,
    recurringRules,
    recurringOccurrences,
    tuitionStudents,
    contacts,
    debtEntries,
    monthlyGoals,
    savingsGoals,
    categoryReallocations,
  };
}

/**
 * Formats an overspend status badge descriptor using an explicitly supplied
 * mask-aware `formatAmount` callback (never hardcodes raw BDT formatting).
 */
export function formatNeutralizationBadgeText(
  badge: OverspendBadgeDescriptor,
  formatAmount: (paisa: Paisa) => string,
): string {
  if (badge.status === 'none' || badge.status === 'on_track' || badge.overspentAmountPaisa <= 0) {
    return '';
  }
  const overspentLabel = `Overspent ${formatAmount(badge.overspentAmountPaisa)}`;
  switch (badge.status) {
    case 'neutralized':
      return badge.neutralizedInMonth !== null
        ? `${overspentLabel} • Neutralized in ${formatMonthLabel(badge.neutralizedInMonth)}`
        : `${overspentLabel} • Neutralized`;
    case 'partial':
      return badge.neutralizedInMonth !== null
        ? `${overspentLabel} • ${formatAmount(badge.neutralizedAmountPaisa)} neutralized in ${formatMonthLabel(badge.neutralizedInMonth)}`
        : `${overspentLabel} • Partial`;
    case 'unadjusted':
      return `${overspentLabel} • Unadjusted`;
    case 'pending_review':
      return `${overspentLabel} • Pending Review`;
    case 'expired':
      return `${overspentLabel} • Expired (no next-month limit)`;
  }
}

/**
 * Upserts fields on a `monthlyGoals` record keyed uniquely by `monthKey`, preserving
 * every unspecified field (respects Phase 5 Onboarding goal values cleanly).
 */
export async function upsertMonthlyGoal(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  monthKey: MonthKey,
  patch: MonthlyGoalPatch,
): Promise<MonthlyGoal> {
  if (!isValidMonthKey(monthKey)) {
    throw new Error('Month key must be a valid YYYY-MM value.');
  }

  const existing = await db.monthlyGoals.where('monthKey').equals(monthKey).first();
  const activeExisting =
    existing !== undefined && existing.deletedAt === null ? existing : undefined;

  const baseLimit =
    patch.baseSpendingLimitPaisa !== undefined
      ? patch.baseSpendingLimitPaisa === null
        ? null
        : assertSafePaisa(patch.baseSpendingLimitPaisa, 'Spending limit')
      : (activeExisting?.baseSpendingLimitPaisa ?? null);
  if (baseLimit !== null && baseLimit < 0) {
    throw new Error('Spending limit cannot be negative.');
  }

  const savingsTarget =
    patch.savingsTargetPaisa !== undefined
      ? patch.savingsTargetPaisa === null
        ? null
        : assertSafePaisa(patch.savingsTargetPaisa, 'Savings target')
      : (activeExisting?.savingsTargetPaisa ?? null);
  if (savingsTarget !== null && savingsTarget < 0) {
    throw new Error('Savings target cannot be negative.');
  }

  const manualPartial =
    patch.manualPartialNeutralizePaisa !== undefined
      ? patch.manualPartialNeutralizePaisa === null
        ? null
        : assertSafePaisa(patch.manualPartialNeutralizePaisa, 'Partial neutralization amount')
      : (activeExisting?.manualPartialNeutralizePaisa ?? null);
  if (manualPartial !== null && manualPartial < 0) {
    throw new Error('Partial neutralization amount cannot be negative.');
  }

  const clearedBaseLimit = patch.baseSpendingLimitPaisa === null;
  const nextNeutralizationMode =
    patch.neutralizationMode ??
    (clearedBaseLimit ? 'none' : (activeExisting?.neutralizationMode ?? 'none'));
  const nextManualPartial =
    patch.manualPartialNeutralizePaisa !== undefined
      ? manualPartial
      : clearedBaseLimit
        ? null
        : (activeExisting?.manualPartialNeutralizePaisa ?? null);

  return outbox.putSyncedRecord('monthlyGoals', {
    ...(existing !== undefined ? existing : {}),
    id: existing?.id ?? crypto.randomUUID(),
    deletedAt: null,
    monthKey,
    baseSpendingLimitPaisa: baseLimit,
    savingsTargetPaisa: savingsTarget,
    neutralizationMode: nextNeutralizationMode,
    manualPartialNeutralizePaisa: nextManualPartial,
    reviewCompletedAt:
      patch.reviewCompletedAt !== undefined
        ? patch.reviewCompletedAt
        : (activeExisting?.reviewCompletedAt ?? null),
  });
}

/**
 * Persists a reversible Overspend Neutralization choice (`full`, `partial`, `fresh_start`)
 * for `monthKey`, validating `partial` strictly within `0..prevRawOverspendPaisa`.
 */
export async function applyNeutralizationDecision(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  monthKey: MonthKey,
  decision: NeutralizationDecision,
  prevRawOverspendPaisa?: Paisa,
): Promise<MonthlyGoal> {
  if (!isValidMonthKey(monthKey)) {
    throw new Error('Month key must be a valid YYYY-MM value.');
  }

  if (decision.mode === 'full') {
    return upsertMonthlyGoal(outbox, db, monthKey, {
      neutralizationMode: 'full',
      manualPartialNeutralizePaisa: null,
    });
  }

  if (decision.mode === 'fresh_start') {
    return upsertMonthlyGoal(outbox, db, monthKey, {
      neutralizationMode: 'fresh_start',
      manualPartialNeutralizePaisa: null,
    });
  }

  const partialAmount = assertSafePaisa(
    decision.manualPartialNeutralizePaisa,
    'Partial neutralization amount',
  );
  if (partialAmount < 0) {
    throw new Error('Partial neutralization amount cannot be negative.');
  }

  // Derive prior-month deficit from current DB if caller didn't pass an explicit value.
  let maxDeficit = prevRawOverspendPaisa;
  if (maxDeficit === undefined) {
    const prevKey = prevMonth(monthKey);
    const snapshot = await loadAccountingSnapshotFromDb(db);
    const prevRes = computeSpendingLimitsAndStreaks(snapshot, prevKey, {
      todayLocalDate: `${monthKey}-01`,
    });
    maxDeficit = prevRes.currentLimit.rawOverspendPaisa;
  }

  if (partialAmount > maxDeficit) {
    throw new Error(
      'Partial neutralization amount cannot exceed the prior month’s overspend deficit.',
    );
  }

  return upsertMonthlyGoal(outbox, db, monthKey, {
    neutralizationMode: 'partial',
    manualPartialNeutralizePaisa: partialAmount,
  });
}

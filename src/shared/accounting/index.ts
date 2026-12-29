import { compareMonthKeys, nextMonth, remainingDaysInMonth, type MonthKey } from '../calendar';
import {
  computeMonthlyAnalyticsFromNormalized,
  computeMultiMonthTrendFromTimelines,
  computeTuitionBoardFromNormalized,
} from './analytics-and-tuition';
import {
  buildMonthlyTimeline,
  computeNetWorthFromNormalized,
  createZeroMonthlyCashflow,
  mapTimelineToSavingsLedger,
} from './ledger-and-balances';
import {
  buildLimitsFromTimeline,
  computeStreaksFromTimelines,
  createNoLimitSummary,
} from './limits-and-streaks';
import { normalizeSnapshot, type NormalizedSnapshot } from './normalize';
import { computeSafeToSpendFromNormalized } from './recurring-and-safe-to-spend';
import {
  computeEmergencyRunwayFromNormalized,
  computeSinkingFundsFromNormalized,
} from './savings-health';
import type {
  AccountingClockOptions,
  AccountingSnapshot,
  FullAccountingState,
  MonthlyAccountingSummary,
  MonthlyCashflowAndSavings,
  MonthlySpendingLimitSummary,
} from './types';

export * from './types';
export {
  computeWalletBalances,
  computeNetWorth,
  computeMonthlyCashflowAndSavings,
  computeSavingsLedger,
} from './ledger-and-balances';
export { computeSafeToSpend } from './recurring-and-safe-to-spend';
export { computeSpendingLimitsAndStreaks } from './limits-and-streaks';
export { computeEmergencyRunway, computeSinkingFunds } from './savings-health';
export {
  UNCATEGORIZED_CATEGORY_KEY,
  computeCategoryCaps,
  computeMonthlyAnalytics,
  computeMultiMonthTrend,
  computeTuitionBoard,
} from './analytics-and-tuition';

function assembleMonthlySummary(
  norm: NormalizedSnapshot,
  timeline: readonly MonthlyCashflowAndSavings[],
  limitsTimeline: readonly MonthlySpendingLimitSummary[],
  monthKey: MonthKey,
  options: AccountingClockOptions,
): MonthlyAccountingSummary {
  const cashflow =
    timeline.find((row) => row.monthKey === monthKey) ?? createZeroMonthlyCashflow(monthKey);
  const limits =
    limitsTimeline.find((l) => l.monthKey === monthKey) ??
    createNoLimitSummary(
      monthKey,
      0,
      norm.monthlyGoalsByMonth.get(monthKey)?.savingsTargetPaisa ?? null,
      remainingDaysInMonth(monthKey, options.todayLocalDate),
    );

  const streaks = computeStreaksFromTimelines(timeline, limitsTimeline, monthKey);
  const netWorth = computeNetWorthFromNormalized(norm, { kind: 'month', monthKey });
  const safeToSpend = computeSafeToSpendFromNormalized(
    norm,
    monthKey,
    cashflow.closingOnBudgetBalancePaisa,
  );
  const runway = computeEmergencyRunwayFromNormalized(
    norm,
    monthKey,
    netWorth.liquidSavingsBalancePaisa,
    netWorth.totalWealthSavingsPaisa,
  );
  const sinkingFunds = computeSinkingFundsFromNormalized(
    norm,
    monthKey,
    netWorth.liquidSavingsBalancePaisa,
  );
  const analytics = computeMonthlyAnalyticsFromNormalized(
    norm,
    monthKey,
    limits.effectiveLimitPaisa,
  );
  const tuition = computeTuitionBoardFromNormalized(norm, monthKey);

  return {
    monthKey,
    todayLocalDate: options.todayLocalDate,
    cashflow,
    netWorth,
    safeToSpend,
    limits,
    streaks,
    runway,
    sinkingFunds,
    analytics,
    tuition,
  };
}

export function computeMonthlySummary(
  snapshot: AccountingSnapshot,
  monthKey: MonthKey,
  options: AccountingClockOptions,
): MonthlyAccountingSummary {
  const norm = normalizeSnapshot(snapshot);
  const timeline = buildMonthlyTimeline(norm, nextMonth(monthKey));
  const limitsTimeline = buildLimitsFromTimeline(norm, timeline, options);
  return assembleMonthlySummary(norm, timeline, limitsTimeline, monthKey, options);
}

export function computeFullAccountingState(
  snapshot: AccountingSnapshot,
  targetMonthKey: MonthKey,
  options: AccountingClockOptions,
): FullAccountingState {
  const norm = normalizeSnapshot(snapshot);
  const timeline = buildMonthlyTimeline(norm, nextMonth(targetMonthKey));
  const limitsTimeline = buildLimitsFromTimeline(norm, timeline, options);
  const summary = assembleMonthlySummary(norm, timeline, limitsTimeline, targetMonthKey, options);
  const savingsLedger = mapTimelineToSavingsLedger(
    timeline.filter((row) => compareMonthKeys(row.monthKey, targetMonthKey) <= 0),
  );

  return {
    ...summary,
    savingsLedger,
    trend6M: computeMultiMonthTrendFromTimelines(timeline, limitsTimeline, targetMonthKey, 6),
    trend12M: computeMultiMonthTrendFromTimelines(timeline, limitsTimeline, targetMonthKey, 12),
  };
}

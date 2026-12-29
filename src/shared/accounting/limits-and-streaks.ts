import {
  compareMonthKeys,
  nextMonth,
  prevMonth,
  remainingDaysInMonth,
  type MonthKey,
} from '../calendar';
import { subPaisa, type Paisa } from '../money';
import { buildMonthlyTimeline } from './ledger-and-balances';
import { monthOf, normalizeSnapshot, percentRatio, type NormalizedSnapshot } from './normalize';
import type {
  AccountingClockOptions,
  AccountingSnapshot,
  BudgetStreaksSummary,
  MonthlyCashflowAndSavings,
  MonthlySpendingLimitSummary,
  OverspendBadgeDescriptor,
  SpendingAlertTier,
  SpendingLimitsAndStreaksResult,
} from './types';

function clampPaisa(value: Paisa, min: Paisa, max: Paisa): Paisa {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function resolveAlertTier(
  effectiveLimitPaisa: Paisa | null,
  onBudgetExpensePaisa: Paisa,
): SpendingAlertTier {
  if (effectiveLimitPaisa === null) {
    return 'no_limit';
  }
  const eff = BigInt(effectiveLimitPaisa);
  const exp = BigInt(onBudgetExpensePaisa);
  if (eff === 0n) {
    return exp > 0n ? 'overspent' : 'on_track';
  }
  if (exp > eff) {
    return 'overspent';
  }
  if (exp * 100n >= eff * 80n) {
    return 'warning';
  }
  return 'on_track';
}

export function createNoLimitSummary(
  monthKey: MonthKey,
  onBudgetExpensePaisa: Paisa,
  savingsTargetPaisa: Paisa | null,
  remainingDays: number,
): MonthlySpendingLimitSummary {
  return {
    monthKey,
    baseSpendingLimitPaisa: null,
    savingsTargetPaisa,
    neutralizationMode: 'none',
    carriedOverspendFromPrevPaisa: 0,
    absorbedOverflowPaisa: 0,
    effectiveLimitPaisa: null,
    onBudgetExpensePaisa,
    rawOverspendPaisa: 0,
    remainingBudgetPaisa: null,
    remainingDays,
    safeDailySpendPaisa: null,
    limitUsagePercent: null,
    alertTier: 'no_limit',
    overspendBadge: {
      overspentAmountPaisa: 0,
      status: 'none',
      neutralizedInMonth: null,
      neutralizedAmountPaisa: 0,
    },
  };
}

/**
 * Evaluates Formulas 3 & 4 for every month in `timeline`.
 * Callers wanting the `overspendBadge` for `targetMonthKey` should pass a
 * timeline ending at `nextMonth(targetMonthKey)` so next-month choices resolve.
 */
export function buildLimitsFromTimeline(
  norm: NormalizedSnapshot,
  timeline: readonly MonthlyCashflowAndSavings[],
  options: AccountingClockOptions,
): MonthlySpendingLimitSummary[] {
  const todayMonthKey = monthOf(options.todayLocalDate);
  const results: MonthlySpendingLimitSummary[] = [];

  let prevRawOverspend = 0;

  for (let i = 0; i < timeline.length; i += 1) {
    const row = timeline[i];
    if (!row) {
      continue;
    }
    const goal = norm.monthlyGoalsByMonth.get(row.monthKey);
    const baseLimit = goal?.baseSpendingLimitPaisa ?? null;
    const savingsTarget = goal?.savingsTargetPaisa ?? null;
    const mode = goal?.neutralizationMode ?? 'none';
    const remainingDays = remainingDaysInMonth(row.monthKey, options.todayLocalDate);

    if (baseLimit === null) {
      results.push(
        createNoLimitSummary(row.monthKey, row.onBudgetExpensePaisa, savingsTarget, remainingDays),
      );
      // Unset-month expiration rule: deficit does not jump silently to M+1.
      prevRawOverspend = 0;
      continue;
    }

    let carriedOverspendFromPrevPaisa = 0;
    if (prevRawOverspend > 0) {
      switch (mode) {
        case 'full':
          carriedOverspendFromPrevPaisa = prevRawOverspend;
          break;
        case 'partial':
          carriedOverspendFromPrevPaisa = clampPaisa(
            goal?.manualPartialNeutralizePaisa ?? 0,
            0,
            prevRawOverspend,
          );
          break;
        case 'fresh_start':
        case 'none':
          carriedOverspendFromPrevPaisa = 0;
          break;
      }
    }

    const rawDiff = subPaisa(baseLimit, carriedOverspendFromPrevPaisa);
    const effectiveLimitPaisa = rawDiff > 0 ? rawDiff : 0;
    const absorbedOverflowPaisa =
      carriedOverspendFromPrevPaisa > baseLimit
        ? subPaisa(carriedOverspendFromPrevPaisa, baseLimit)
        : 0;

    // No double-spill: RawOverspend_M measures actual expense vs floored EffectiveLimit_M.
    const overspendDiff = subPaisa(row.onBudgetExpensePaisa, effectiveLimitPaisa);
    const rawOverspendPaisa = overspendDiff > 0 ? overspendDiff : 0;
    const remainingDiff = subPaisa(effectiveLimitPaisa, row.onBudgetExpensePaisa);
    const remainingBudgetPaisa = remainingDiff > 0 ? remainingDiff : 0;
    const safeDailySpendPaisa = Number(BigInt(remainingBudgetPaisa) / BigInt(remainingDays));
    const limitUsagePercent =
      effectiveLimitPaisa > 0
        ? percentRatio(BigInt(row.onBudgetExpensePaisa), BigInt(effectiveLimitPaisa))
        : null;
    const alertTier = resolveAlertTier(effectiveLimitPaisa, row.onBudgetExpensePaisa);

    results.push({
      monthKey: row.monthKey,
      baseSpendingLimitPaisa: baseLimit,
      savingsTargetPaisa: savingsTarget,
      neutralizationMode: mode,
      carriedOverspendFromPrevPaisa,
      absorbedOverflowPaisa,
      effectiveLimitPaisa,
      onBudgetExpensePaisa: row.onBudgetExpensePaisa,
      rawOverspendPaisa,
      remainingBudgetPaisa,
      remainingDays,
      safeDailySpendPaisa,
      limitUsagePercent,
      alertTier,
      overspendBadge: {
        overspentAmountPaisa: rawOverspendPaisa,
        status: rawOverspendPaisa > 0 ? 'none' : 'on_track',
        neutralizedInMonth: null,
        neutralizedAmountPaisa: 0,
      },
    });

    prevRawOverspend = rawOverspendPaisa;
  }

  // Populate each month's overspendBadge from month M+1's neutralization decision.
  return results.map((item, idx) => {
    if (item.baseSpendingLimitPaisa === null) {
      return item;
    }
    if (item.rawOverspendPaisa === 0) {
      return {
        ...item,
        overspendBadge: {
          overspentAmountPaisa: 0,
          status: 'on_track',
          neutralizedInMonth: null,
          neutralizedAmountPaisa: 0,
        },
      };
    }

    const nextItem = results[idx + 1];
    const nextMonthKey = nextItem?.monthKey ?? nextMonth(item.monthKey);
    const nextHasStarted = compareMonthKeys(todayMonthKey, nextMonthKey) >= 0;

    let badge: OverspendBadgeDescriptor;
    if (!nextItem || nextItem.baseSpendingLimitPaisa === null) {
      badge = {
        overspentAmountPaisa: item.rawOverspendPaisa,
        status: nextHasStarted ? 'expired' : 'none',
        neutralizedInMonth: null,
        neutralizedAmountPaisa: 0,
      };
    } else {
      switch (nextItem.neutralizationMode) {
        case 'full':
          badge = {
            overspentAmountPaisa: item.rawOverspendPaisa,
            status: 'neutralized',
            neutralizedInMonth: nextItem.monthKey,
            neutralizedAmountPaisa: nextItem.carriedOverspendFromPrevPaisa,
          };
          break;
        case 'partial':
          badge = {
            overspentAmountPaisa: item.rawOverspendPaisa,
            status:
              nextItem.carriedOverspendFromPrevPaisa >= item.rawOverspendPaisa
                ? 'neutralized'
                : nextItem.carriedOverspendFromPrevPaisa > 0
                  ? 'partial'
                  : 'unadjusted',
            neutralizedInMonth:
              nextItem.carriedOverspendFromPrevPaisa > 0 ? nextItem.monthKey : null,
            neutralizedAmountPaisa: nextItem.carriedOverspendFromPrevPaisa,
          };
          break;
        case 'fresh_start':
          badge = {
            overspentAmountPaisa: item.rawOverspendPaisa,
            status: 'unadjusted',
            neutralizedInMonth: null,
            neutralizedAmountPaisa: 0,
          };
          break;
        case 'none':
          badge = {
            overspentAmountPaisa: item.rawOverspendPaisa,
            status: nextHasStarted ? 'pending_review' : 'none',
            neutralizedInMonth: null,
            neutralizedAmountPaisa: 0,
          };
          break;
      }
    }

    return { ...item, overspendBadge: badge };
  });
}

export function computeStreaksFromTimelines(
  timeline: readonly MonthlyCashflowAndSavings[],
  limits: readonly MonthlySpendingLimitSummary[],
  targetMonthKey: MonthKey,
): BudgetStreaksSummary {
  const closedEndMonth = prevMonth(targetMonthKey);
  let limitStreak = 0;
  let limitActive = true;
  let savingsStreak = 0;
  let savingsActive = true;
  let evaluatedThroughMonth: MonthKey | null = null;

  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const row = timeline[i];
    const limit = limits[i];
    if (!row || !limit) {
      continue;
    }
    if (compareMonthKeys(row.monthKey, closedEndMonth) > 0) {
      continue;
    }
    if (evaluatedThroughMonth === null) {
      evaluatedThroughMonth = row.monthKey;
    }

    if (limitActive && limit.effectiveLimitPaisa !== null) {
      if (row.onBudgetExpensePaisa <= limit.effectiveLimitPaisa) {
        limitStreak += 1;
      } else {
        limitActive = false;
      }
    }

    if (savingsActive && limit.savingsTargetPaisa !== null) {
      if (row.savings.netSavingsPaisa >= limit.savingsTargetPaisa) {
        savingsStreak += 1;
      } else {
        savingsActive = false;
      }
    }

    if (!limitActive && !savingsActive) {
      break;
    }
  }

  return {
    evaluatedThroughMonth,
    withinSpendingLimitStreak: limitStreak,
    metSavingsTargetStreak: savingsStreak,
  };
}

export function computeSpendingLimitsAndStreaks(
  snapshot: AccountingSnapshot,
  targetMonthKey: MonthKey,
  options: AccountingClockOptions,
): SpendingLimitsAndStreaksResult {
  const norm = normalizeSnapshot(snapshot);
  const timeline = buildMonthlyTimeline(norm, nextMonth(targetMonthKey));
  const limits = buildLimitsFromTimeline(norm, timeline, options);
  const currentLimit =
    limits.find((l) => l.monthKey === targetMonthKey) ??
    createNoLimitSummary(
      targetMonthKey,
      0,
      norm.monthlyGoalsByMonth.get(targetMonthKey)?.savingsTargetPaisa ?? null,
      remainingDaysInMonth(targetMonthKey, options.todayLocalDate),
    );
  const streaks = computeStreaksFromTimelines(timeline, limits, targetMonthKey);
  return { currentLimit, streaks };
}

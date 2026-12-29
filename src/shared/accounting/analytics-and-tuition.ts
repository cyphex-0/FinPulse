import {
  clampDayToMonth,
  compareMonthKeys,
  daysInMonth,
  enumerateMonths,
  nextMonth,
  prevMonth,
  addMonths,
  type MonthKey,
} from '../calendar';
import { addPaisa, dividePaisaHalfUp, subPaisa, sumPaisa, type Paisa } from '../money';
import type { Transaction } from '../schema';
import { buildMonthlyTimeline } from './ledger-and-balances';
import { buildLimitsFromTimeline } from './limits-and-streaks';
import {
  compareAscii,
  expandExpenseLines,
  monthOf,
  normalizeSnapshot,
  percentRatio,
  type NormalizedSnapshot,
} from './normalize';
import type {
  AccountingClockOptions,
  AccountingSnapshot,
  CategoryBreakdownNode,
  ConsecutiveOverspendCallout,
  DailyTrendPoint,
  EffectiveCategoryCap,
  ExpandedExpenseLine,
  GoalBarStatus,
  MonthlyAnalyticsSummary,
  MonthlyCashflowAndSavings,
  MonthlySpendingLimitSummary,
  MultiMonthTrendPoint,
  MultiMonthTrendSummary,
  TopExpenseItem,
  TuitionBoardSummary,
  TuitionStatus,
  TuitionStudentBoardItem,
  WalletSpendingItem,
} from './types';

export const UNCATEGORIZED_CATEGORY_KEY = '__uncategorized__' as const;

function getOnBudgetExpenseTransactionsForMonth(
  norm: NormalizedSnapshot,
  monthKey: MonthKey,
): Transaction[] {
  const results: Transaction[] = [];
  for (const tx of norm.transactions) {
    if (tx.kind !== 'expense' || monthOf(tx.date) !== monthKey) {
      continue;
    }
    const wallet = norm.walletsById.get(tx.walletId);
    if (!wallet || !wallet.isOnBudget) {
      continue;
    }
    results.push(tx);
  }
  return results;
}

function getLineSpendBySubCategoryForMonth(
  norm: NormalizedSnapshot,
  monthKey: MonthKey,
): Map<string, Paisa> {
  const map = new Map<string, Paisa>();
  for (const tx of getOnBudgetExpenseTransactionsForMonth(norm, monthKey)) {
    for (const line of expandExpenseLines(tx, norm.splitsByTxId)) {
      if (line.subCategoryId === null) {
        continue;
      }
      map.set(line.subCategoryId, addPaisa(map.get(line.subCategoryId) ?? 0, line.amountPaisa));
    }
  }
  return map;
}

export function computeCategoryCapsFromNormalized(
  norm: NormalizedSnapshot,
  monthKey: MonthKey,
): EffectiveCategoryCap[] {
  const spendBySub = getLineSpendBySubCategoryForMonth(norm, monthKey);
  const incomingBySub = new Map<string, Paisa>();
  const outgoingBySub = new Map<string, Paisa>();

  for (const realloc of norm.categoryReallocations) {
    if (realloc.monthKey !== monthKey) {
      continue;
    }
    outgoingBySub.set(
      realloc.fromSubCategoryId,
      addPaisa(outgoingBySub.get(realloc.fromSubCategoryId) ?? 0, realloc.amountPaisa),
    );
    incomingBySub.set(
      realloc.toSubCategoryId,
      addPaisa(incomingBySub.get(realloc.toSubCategoryId) ?? 0, realloc.amountPaisa),
    );
  }

  const subCategories = norm.categories
    .filter((c) => c.parentId !== null && c.role === 'expense')
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  return subCategories.map((sub) => {
    const incomingReallocationsPaisa = incomingBySub.get(sub.id) ?? 0;
    const outgoingReallocationsPaisa = outgoingBySub.get(sub.id) ?? 0;
    const spentPaisa = spendBySub.get(sub.id) ?? 0;

    // Uncapped sub-category guard: keep null / false when no base cap and zero reallocations.
    let effectiveCapPaisa: Paisa | null;
    if (
      sub.monthlyCapPaisa === null &&
      incomingReallocationsPaisa === 0 &&
      outgoingReallocationsPaisa === 0
    ) {
      effectiveCapPaisa = null;
    } else {
      const adjusted = subPaisa(
        addPaisa(sub.monthlyCapPaisa ?? 0, incomingReallocationsPaisa),
        outgoingReallocationsPaisa,
      );
      effectiveCapPaisa = adjusted > 0 ? adjusted : 0;
    }

    const isOverspent = effectiveCapPaisa !== null && spentPaisa > effectiveCapPaisa;
    const overspentAmountPaisa =
      isOverspent && effectiveCapPaisa !== null ? subPaisa(spentPaisa, effectiveCapPaisa) : 0;

    return {
      monthKey,
      subCategoryId: sub.id,
      parentCategoryId: sub.parentId,
      name: sub.name,
      baseCapPaisa: sub.monthlyCapPaisa,
      incomingReallocationsPaisa,
      outgoingReallocationsPaisa,
      effectiveCapPaisa,
      spentPaisa,
      isOverspent,
      overspentAmountPaisa,
    };
  });
}

function buildCategoryBreakdown(
  norm: NormalizedSnapshot,
  lines: readonly ExpandedExpenseLine[],
  totalOnBudgetExpensePaisa: Paisa,
): CategoryBreakdownNode[] {
  const parentAgg = new Map<
    string,
    {
      name: string;
      amountPaisa: Paisa;
      lineCount: number;
      txIds: Set<string>;
      children: Map<
        string,
        {
          name: string;
          amountPaisa: Paisa;
          lineCount: number;
          txIds: Set<string>;
        }
      >;
    }
  >();

  for (const line of lines) {
    const subId = line.subCategoryId ?? UNCATEGORIZED_CATEGORY_KEY;
    const subCat =
      line.subCategoryId !== null ? norm.categoriesById.get(line.subCategoryId) : undefined;
    const parentId = subCat?.parentId ?? subCat?.id ?? UNCATEGORIZED_CATEGORY_KEY;
    const parentCat = norm.categoriesById.get(parentId);
    const parentName = parentCat?.name ?? 'Uncategorized';
    const subName = subCat?.name ?? 'Uncategorized';

    let pEntry = parentAgg.get(parentId);
    if (!pEntry) {
      pEntry = {
        name: parentName,
        amountPaisa: 0,
        lineCount: 0,
        txIds: new Set(),
        children: new Map(),
      };
      parentAgg.set(parentId, pEntry);
    }
    pEntry.amountPaisa = addPaisa(pEntry.amountPaisa, line.amountPaisa);
    pEntry.lineCount += 1;
    pEntry.txIds.add(line.transactionId);

    let cEntry = pEntry.children.get(subId);
    if (!cEntry) {
      cEntry = { name: subName, amountPaisa: 0, lineCount: 0, txIds: new Set() };
      pEntry.children.set(subId, cEntry);
    }
    cEntry.amountPaisa = addPaisa(cEntry.amountPaisa, line.amountPaisa);
    cEntry.lineCount += 1;
    cEntry.txIds.add(line.transactionId);
  }

  return [...parentAgg.entries()]
    .map(([categoryId, data]) => ({
      categoryId,
      name: data.name,
      amountPaisa: data.amountPaisa,
      percentOfExpense: percentRatio(BigInt(data.amountPaisa), BigInt(totalOnBudgetExpensePaisa)),
      lineCount: data.lineCount,
      transactionIds: [...data.txIds],
      children: [...data.children.entries()]
        .map(([subCategoryId, subData]) => ({
          subCategoryId,
          name: subData.name,
          amountPaisa: subData.amountPaisa,
          percentOfExpense: percentRatio(
            BigInt(subData.amountPaisa),
            BigInt(totalOnBudgetExpensePaisa),
          ),
          lineCount: subData.lineCount,
          transactionIds: [...subData.txIds],
        }))
        .sort((a, b) => b.amountPaisa - a.amountPaisa || a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => b.amountPaisa - a.amountPaisa || a.name.localeCompare(b.name));
}

function buildConsecutiveOverspendCallouts(
  norm: NormalizedSnapshot,
  endMonthKey: MonthKey,
): ConsecutiveOverspendCallout[] {
  if (norm.earliestMonthKey === null || compareMonthKeys(endMonthKey, norm.earliestMonthKey) < 0) {
    return [];
  }
  const latestCaps = computeCategoryCapsFromNormalized(norm, endMonthKey);
  const capsCache = new Map<MonthKey, ReadonlyMap<string, EffectiveCategoryCap>>();
  const getCapForMonth = (monthKey: MonthKey, subCategoryId: string) => {
    let bySub = capsCache.get(monthKey);
    if (!bySub) {
      bySub = new Map(
        computeCategoryCapsFromNormalized(norm, monthKey).map((c) => [c.subCategoryId, c]),
      );
      capsCache.set(monthKey, bySub);
    }
    return bySub.get(subCategoryId);
  };
  const callouts: ConsecutiveOverspendCallout[] = [];

  for (const latest of latestCaps) {
    if (!latest.isOverspent || latest.effectiveCapPaisa === null) {
      continue;
    }
    const streakMonths: MonthKey[] = [endMonthKey];
    let cursor = prevMonth(endMonthKey);
    while (compareMonthKeys(cursor, norm.earliestMonthKey) >= 0) {
      const cap = getCapForMonth(cursor, latest.subCategoryId);
      if (!cap || !cap.isOverspent) {
        break;
      }
      streakMonths.unshift(cursor);
      cursor = prevMonth(cursor);
    }

    if (streakMonths.length >= 2) {
      callouts.push({
        subCategoryId: latest.subCategoryId,
        name: latest.name,
        consecutiveMonths: streakMonths.length,
        latestEffectiveCapPaisa: latest.effectiveCapPaisa,
        latestSpentPaisa: latest.spentPaisa,
        months: streakMonths,
      });
    }
  }

  return callouts.sort(
    (a, b) => b.consecutiveMonths - a.consecutiveMonths || a.name.localeCompare(b.name),
  );
}

function mapGoalBarStatus(limit: MonthlySpendingLimitSummary | undefined): GoalBarStatus {
  if (!limit || limit.baseSpendingLimitPaisa === null) {
    return 'no_limit';
  }
  if (limit.rawOverspendPaisa === 0) {
    return 'on_track';
  }
  switch (limit.overspendBadge.status) {
    case 'neutralized':
      return 'neutralized';
    case 'partial':
      return 'partial';
    case 'unadjusted':
      return 'unadjusted';
    case 'pending_review':
      return 'pending_review';
    case 'expired':
    case 'none':
    case 'on_track':
      return 'over_budget';
  }
}

export function computeMonthlyAnalyticsFromNormalized(
  norm: NormalizedSnapshot,
  monthKey: MonthKey,
  effectiveLimitPaisa: Paisa | null,
): MonthlyAnalyticsSummary {
  const monthTxs = getOnBudgetExpenseTransactionsForMonth(norm, monthKey);
  const lines: ExpandedExpenseLine[] = [];
  for (const tx of monthTxs) {
    lines.push(...expandExpenseLines(tx, norm.splitsByTxId));
  }

  const totalOnBudgetExpensePaisa = sumPaisa(monthTxs.map((t) => t.totalAmountPaisa));
  const receiptCount = monthTxs.length;

  const categoryBreakdown = buildCategoryBreakdown(norm, lines, totalOnBudgetExpensePaisa);
  const categoryCaps = computeCategoryCapsFromNormalized(norm, monthKey);

  // Essential vs Want split (line-item level)
  let essentialPaisa = 0;
  let wantPaisa = 0;
  const essentialTxIds = new Set<string>();
  const wantTxIds = new Set<string>();
  for (const line of lines) {
    if (line.necessity === 'essential') {
      essentialPaisa = addPaisa(essentialPaisa, line.amountPaisa);
      essentialTxIds.add(line.transactionId);
    } else {
      wantPaisa = addPaisa(wantPaisa, line.amountPaisa);
      wantTxIds.add(line.transactionId);
    }
  }
  const essWantTotal = addPaisa(essentialPaisa, wantPaisa);

  // Micro-Leakage (line-item level)
  const thresholdPaisa = norm.preferences.microLeakageThresholdPaisa;
  const mode = norm.preferences.microLeakageMode;
  const microItems = lines.filter((line) => {
    if (line.amountPaisa > thresholdPaisa) {
      return false;
    }
    if (mode === 'want_only' && line.necessity !== 'want') {
      return false;
    }
    return true;
  });
  const microTxIds = new Set(microItems.map((i) => i.transactionId));

  // Top 5 Biggest Expenses (receipt level)
  const top5Expenses: TopExpenseItem[] = [...monthTxs]
    .sort(
      (a, b) =>
        b.totalAmountPaisa - a.totalAmountPaisa ||
        compareAscii(b.occurredAt, a.occurredAt) ||
        compareAscii(a.id, b.id),
    )
    .slice(0, 5)
    .map((tx) => ({
      transactionId: tx.id,
      date: tx.date,
      occurredAt: tx.occurredAt,
      walletId: tx.walletId,
      subCategoryId: tx.subCategoryId,
      isSplit: tx.isSplit,
      amountPaisa: tx.totalAmountPaisa,
      note: tx.note,
    }));

  // Daily Spending Trend (Day 1..daysInMonth) with exact BigInt spike flag (2x > 3x reference)
  const totalDays = daysInMonth(monthKey);
  const dailyAverageLinePaisa = dividePaisaHalfUp(totalOnBudgetExpensePaisa, totalDays);
  const dailyLimitLinePaisa =
    effectiveLimitPaisa !== null ? dividePaisaHalfUp(effectiveLimitPaisa, totalDays) : null;
  const referenceLinePaisa = dailyLimitLinePaisa ?? dailyAverageLinePaisa;

  const dailyBuckets = new Map<string, { amountPaisa: Paisa; txIds: string[] }>();
  for (const tx of monthTxs) {
    const existing = dailyBuckets.get(tx.date);
    if (existing) {
      existing.amountPaisa = addPaisa(existing.amountPaisa, tx.totalAmountPaisa);
      existing.txIds.push(tx.id);
    } else {
      dailyBuckets.set(tx.date, { amountPaisa: tx.totalAmountPaisa, txIds: [tx.id] });
    }
  }

  const dailyTrend: DailyTrendPoint[] = [];
  for (let day = 1; day <= totalDays; day += 1) {
    const date = clampDayToMonth(monthKey, day);
    const bucket = dailyBuckets.get(date);
    const amountPaisa = bucket?.amountPaisa ?? 0;
    const isSpike =
      referenceLinePaisa > 0 &&
      amountPaisa > 0 &&
      2n * BigInt(amountPaisa) > 3n * BigInt(referenceLinePaisa);
    dailyTrend.push({
      date,
      dayOfMonth: day,
      amountPaisa,
      transactionIds: bucket?.txIds ?? [],
      isSpike,
    });
  }

  // Wallet-Wise spending (receipt level)
  const walletMap = new Map<
    string,
    { amountPaisa: Paisa; receiptCount: number; txIds: string[] }
  >();
  for (const tx of monthTxs) {
    const existing = walletMap.get(tx.walletId);
    if (existing) {
      existing.amountPaisa = addPaisa(existing.amountPaisa, tx.totalAmountPaisa);
      existing.receiptCount += 1;
      existing.txIds.push(tx.id);
    } else {
      walletMap.set(tx.walletId, {
        amountPaisa: tx.totalAmountPaisa,
        receiptCount: 1,
        txIds: [tx.id],
      });
    }
  }
  const walletSpending: WalletSpendingItem[] = [...walletMap.entries()]
    .map(([walletId, data]) => ({
      walletId,
      name: norm.walletsById.get(walletId)?.name ?? walletId,
      amountPaisa: data.amountPaisa,
      percentOfExpense: percentRatio(BigInt(data.amountPaisa), BigInt(totalOnBudgetExpensePaisa)),
      receiptCount: data.receiptCount,
      transactionIds: data.txIds,
    }))
    .sort((a, b) => b.amountPaisa - a.amountPaisa || a.name.localeCompare(b.name));

  // MoM comparison
  const previousMonthKey = prevMonth(monthKey);
  const previousExpensePaisa = sumPaisa(
    getOnBudgetExpenseTransactionsForMonth(norm, previousMonthKey).map((t) => t.totalAmountPaisa),
  );
  const deltaPaisa = subPaisa(totalOnBudgetExpensePaisa, previousExpensePaisa);
  const deltaPercent =
    previousExpensePaisa > 0
      ? percentRatio(BigInt(deltaPaisa), BigInt(previousExpensePaisa))
      : null;
  const direction = deltaPaisa > 0 ? 'up' : deltaPaisa < 0 ? 'down' : 'flat';

  const consecutiveOverspendCallouts = buildConsecutiveOverspendCallouts(norm, monthKey);

  return {
    monthKey,
    totalOnBudgetExpensePaisa,
    receiptCount,
    categoryBreakdown,
    categoryCaps,
    essentialVsWant: {
      totalPaisa: essWantTotal,
      essentialPaisa,
      wantPaisa,
      essentialPercent: percentRatio(BigInt(essentialPaisa), BigInt(essWantTotal)),
      wantPercent: percentRatio(BigInt(wantPaisa), BigInt(essWantTotal)),
      essentialTransactionIds: [...essentialTxIds],
      wantTransactionIds: [...wantTxIds],
    },
    microLeakage: {
      thresholdPaisa,
      mode,
      totalPaisa: sumPaisa(microItems.map((i) => i.amountPaisa)),
      lineCount: microItems.length,
      receiptCount: microTxIds.size,
      items: microItems,
    },
    top5Expenses,
    dailyTrend,
    dailyAverageLinePaisa,
    dailyLimitLinePaisa,
    walletSpending,
    momComparison: {
      currentMonthKey: monthKey,
      previousMonthKey,
      currentExpensePaisa: totalOnBudgetExpensePaisa,
      previousExpensePaisa,
      deltaPaisa,
      deltaPercent,
      direction,
    },
    consecutiveOverspendCallouts,
  };
}

export function computeCategoryCaps(
  snapshot: AccountingSnapshot,
  monthKey: MonthKey,
): EffectiveCategoryCap[] {
  return computeCategoryCapsFromNormalized(normalizeSnapshot(snapshot), monthKey);
}

export function computeMonthlyAnalytics(
  snapshot: AccountingSnapshot,
  monthKey: MonthKey,
  options: AccountingClockOptions,
): MonthlyAnalyticsSummary {
  const norm = normalizeSnapshot(snapshot);
  const timeline = buildMonthlyTimeline(norm, nextMonth(monthKey));
  const limits = buildLimitsFromTimeline(norm, timeline, options);
  const currentLimit = limits.find((l) => l.monthKey === monthKey);
  return computeMonthlyAnalyticsFromNormalized(
    norm,
    monthKey,
    currentLimit?.effectiveLimitPaisa ?? null,
  );
}

export function computeMultiMonthTrendFromTimelines(
  timeline: readonly MonthlyCashflowAndSavings[],
  limits: readonly MonthlySpendingLimitSummary[],
  endMonthKey: MonthKey,
  windowMonths: 6 | 12,
): MultiMonthTrendSummary {
  const startMonthKey = addMonths(endMonthKey, -(windowMonths - 1));
  const windowKeys = enumerateMonths(startMonthKey, endMonthKey);

  const timelineByMonth = new Map(timeline.map((r) => [r.monthKey, r]));
  const limitByMonth = new Map(limits.map((l) => [l.monthKey, l]));

  const points: MultiMonthTrendPoint[] = windowKeys.map((monthKey) => {
    const row = timelineByMonth.get(monthKey);
    const limit = limitByMonth.get(monthKey);
    if (!row) {
      // Months strictly earlier than M_0 (or empty snapshot): clean zero flows.
      return {
        monthKey,
        onBudgetIncomePaisa: 0,
        offBudgetIncomePaisa: 0,
        totalIncomePaisa: 0,
        onBudgetExpensePaisa: 0,
        savedThisMonthPaisa: 0,
        withdrawnThisMonthPaisa: 0,
        netSavingsPaisa: 0,
        savingsRatePercent: 0,
        cumulativeLiquidSavingsPaisa: 0,
        cumulativeInvestmentsPaisa: 0,
        cumulativeTotalWealthSavingsPaisa: 0,
        goalBarStatus: 'no_limit',
      };
    }

    return {
      monthKey,
      onBudgetIncomePaisa: row.onBudgetIncomePaisa,
      offBudgetIncomePaisa: row.offBudgetIncomePaisa,
      totalIncomePaisa: row.totalIncomePaisa,
      onBudgetExpensePaisa: row.onBudgetExpensePaisa,
      savedThisMonthPaisa: row.savings.savedThisMonthPaisa,
      withdrawnThisMonthPaisa: row.savings.withdrawnThisMonthPaisa,
      netSavingsPaisa: row.savings.netSavingsPaisa,
      savingsRatePercent: row.savings.savingsRatePercent,
      cumulativeLiquidSavingsPaisa: row.liquidSavingsBalancePaisa,
      cumulativeInvestmentsPaisa: row.investmentsBalancePaisa,
      cumulativeTotalWealthSavingsPaisa: row.totalWealthSavingsPaisa,
      goalBarStatus: mapGoalBarStatus(limit),
    };
  });

  return {
    endMonthKey,
    windowMonths,
    points,
  };
}

export function computeMultiMonthTrend(
  snapshot: AccountingSnapshot,
  endMonthKey: MonthKey,
  windowMonths: 6 | 12,
  options: AccountingClockOptions,
): MultiMonthTrendSummary {
  const norm = normalizeSnapshot(snapshot);
  const timeline = buildMonthlyTimeline(norm, nextMonth(endMonthKey));
  const limits = buildLimitsFromTimeline(norm, timeline, options);
  return computeMultiMonthTrendFromTimelines(timeline, limits, endMonthKey, windowMonths);
}

export function computeTuitionBoardFromNormalized(
  norm: NormalizedSnapshot,
  monthKey: MonthKey,
): TuitionBoardSummary {
  const visibleStudents = norm.tuitionStudents
    .filter(
      (student) =>
        !student.isArchived ||
        (student.archivedFromMonth !== null &&
          compareMonthKeys(monthKey, student.archivedFromMonth) < 0),
    )
    .sort((a, b) => a.expectedSalaryDay - b.expectedSalaryDay || a.name.localeCompare(b.name));

  const txByStudent = new Map<string, { receivedPaisa: Paisa; txIds: string[] }>();
  for (const tx of norm.transactions) {
    if (tx.kind !== 'income' || tx.tuitionStudentId === null || monthOf(tx.date) !== monthKey) {
      continue;
    }
    const existing = txByStudent.get(tx.tuitionStudentId);
    if (existing) {
      existing.receivedPaisa = addPaisa(existing.receivedPaisa, tx.totalAmountPaisa);
      existing.txIds.push(tx.id);
    } else {
      txByStudent.set(tx.tuitionStudentId, {
        receivedPaisa: tx.totalAmountPaisa,
        txIds: [tx.id],
      });
    }
  }

  let paidCount = 0;
  let partialCount = 0;
  let unpaidCount = 0;

  const students: TuitionStudentBoardItem[] = visibleStudents.map((student) => {
    const entry = txByStudent.get(student.id);
    const receivedPaisa = entry?.receivedPaisa ?? 0;
    const rawRemaining = subPaisa(student.monthlyFeePaisa, receivedPaisa);
    const remainingPaisa = rawRemaining > 0 ? rawRemaining : 0;

    let status: TuitionStatus;
    if (receivedPaisa >= student.monthlyFeePaisa) {
      status = 'PAID';
      paidCount += 1;
    } else if (receivedPaisa > 0) {
      status = 'PARTIAL';
      partialCount += 1;
    } else {
      status = 'UNPAID';
      unpaidCount += 1;
    }

    return {
      studentId: student.id,
      name: student.name,
      monthlyFeePaisa: student.monthlyFeePaisa,
      expectedSalaryDay: student.expectedSalaryDay,
      defaultWalletId: student.defaultWalletId,
      receivedPaisa,
      remainingPaisa,
      status,
      linkedTransactionIds: entry?.txIds ?? [],
    };
  });

  const expectedTotalPaisa = sumPaisa(students.map((s) => s.monthlyFeePaisa));
  const receivedTotalPaisa = sumPaisa(students.map((s) => s.receivedPaisa));
  const pendingTotalPaisa = sumPaisa(students.map((s) => s.remainingPaisa));

  return {
    monthKey,
    students,
    expectedTotalPaisa,
    receivedTotalPaisa,
    pendingTotalPaisa,
    paidCount,
    partialCount,
    unpaidCount,
  };
}

export function computeTuitionBoard(
  snapshot: AccountingSnapshot,
  monthKey: MonthKey,
): TuitionBoardSummary {
  return computeTuitionBoardFromNormalized(normalizeSnapshot(snapshot), monthKey);
}

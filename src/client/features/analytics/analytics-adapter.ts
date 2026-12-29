import { computeFullAccountingState } from '../../../shared/accounting';
import type {
  AccountingSnapshot,
  CategoryBreakdownNode,
  GoalBarStatus,
  MicroLeakageSummary,
  MomComparison,
} from '../../../shared/accounting/types';
import type { LocalDate, MonthKey } from '../../../shared/calendar';
import { DEFAULT_INCLUDE_DIRECT_REPAYMENTS_IN_MONTHLY_SAVINGS } from '../../../shared/constants';
import { addPaisa, assertSafePaisa, subPaisa, sumPaisa, type Paisa } from '../../../shared/money';
import type { AppPreferences, Transaction, Wallet } from '../../../shared/schema';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox } from '../../sync/outbox';
import type { HistorySearchIndex, IndexedTransaction } from '../history/history-filter';
import { upsertAppPreferences } from '../transactions/transaction-service';
import type {
  AnalyticsViewModel,
  CashflowBarItem,
  CategoryDonutSeries,
  DrillDownKey,
  DrillDownRowsResult,
  GoalBarVisualMeta,
  MomBadgeCopy,
  ResolvedDrillDown,
} from './analytics-types';

type WealthContainer = 'savings' | 'investment';

function getWealthContainer(wallet: Wallet | undefined): WealthContainer | null {
  if (wallet === undefined || wallet.isOnBudget) {
    return null;
  }
  if (wallet.containerType === 'savings' || wallet.containerType === 'investment') {
    return wallet.containerType;
  }
  return null;
}

function monthOfDate(date: LocalDate): MonthKey {
  return date.slice(0, 7);
}

/**
 * Classifies a multi-month `GoalBarStatus` into semantic tone + non-color icon cue.
 * Honors `colorize.md` — never communicates status via color alone.
 */
export function classifyGoalBarStatus(status: GoalBarStatus): GoalBarVisualMeta {
  switch (status) {
    case 'on_track':
      return {
        status,
        label: 'On Track',
        shortLabel: 'On Track',
        tone: 'emerald',
        hasBalanceIcon: false,
      };
    case 'neutralized':
      return {
        status,
        label: 'Overspent — Neutralized in Next Month',
        shortLabel: 'Neutralized',
        tone: 'blue',
        hasBalanceIcon: true,
      };
    case 'partial':
      return {
        status,
        label: 'Overspent — Partial Neutralize',
        shortLabel: 'Partial',
        tone: 'amber',
        hasBalanceIcon: true,
      };
    case 'unadjusted':
      return {
        status,
        label: 'Over Budget — Unadjusted',
        shortLabel: 'Unadjusted',
        tone: 'rose',
        hasBalanceIcon: false,
      };
    case 'pending_review':
      return {
        status,
        label: 'Over Budget — Pending Review',
        shortLabel: 'Pending',
        tone: 'rose',
        hasBalanceIcon: false,
      };
    case 'over_budget':
      return {
        status,
        label: 'Over Budget',
        shortLabel: 'Over Budget',
        tone: 'rose',
        hasBalanceIcon: false,
      };
    case 'no_limit':
      return {
        status,
        label: 'No Limit Set',
        shortLabel: 'No Limit',
        tone: 'slate',
        hasBalanceIcon: false,
      };
  }
}

/**
 * Formats the Month-over-Month expense comparison badge.
 * Returns `null` when prior month expense is ৳0 (`deltaPercent === null`) so
 * division-by-zero / misleading badges are gracefully omitted.
 */
export function formatMomBadgeCopy(mom: MomComparison): MomBadgeCopy | null {
  if (mom.previousExpensePaisa <= 0 || mom.deltaPercent === null) {
    return null;
  }
  if (mom.direction === 'flat') {
    return {
      text: 'Same spending as last month',
      tone: 'neutral',
      direction: 'flat',
    };
  }
  const absPct = Math.abs(mom.deltaPercent);
  const pctStr = Number.isInteger(absPct) ? String(absPct) : absPct.toFixed(1);
  if (mom.direction === 'down') {
    return {
      text: `Spending ${pctStr}% lower than last month`,
      tone: 'emerald',
      direction: 'down',
    };
  }
  return {
    text: `Spending ${pctStr}% higher than last month`,
    tone: 'rose',
    direction: 'up',
  };
}

export function computeMicroLeakageTxIds(summary: MicroLeakageSummary): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of summary.items) {
    if (!seen.has(item.transactionId)) {
      seen.add(item.transactionId);
      ids.push(item.transactionId);
    }
  }
  return ids;
}

/**
 * Builds the exact transaction IDs & signed net impact contributing to Formula 5
 * `NetSavings_M` for `monthKey`. Strictly excludes internal `Savings ↔ Investment`
 * transfers and mirrors `includeDirectRepaymentsInMonthlySavings` + per-entry override.
 */
function collectMonthlySavingsFlowTxIds(
  snapshot: AccountingSnapshot,
  monthKey: MonthKey,
): { txIds: string[]; signedSumPaisa: Paisa } {
  const walletsById = new Map<string, Wallet>();
  for (const w of snapshot.wallets) {
    if (w.deletedAt === null) {
      walletsById.set(w.id, w);
    }
  }
  const debtEntriesById = new Map(
    snapshot.debtEntries.filter((d) => d.deletedAt === null).map((d) => [d.id, d]),
  );
  const contactsById = new Map(
    snapshot.contacts.filter((c) => c.deletedAt === null).map((c) => [c.id, c]),
  );
  const defaultIncludeDirect =
    snapshot.preferences?.includeDirectRepaymentsInMonthlySavings ??
    DEFAULT_INCLUDE_DIRECT_REPAYMENTS_IN_MONTHLY_SAVINGS;

  const txIds: string[] = [];
  let signedSumPaisa: Paisa = 0;

  for (const tx of snapshot.transactions) {
    if (tx.deletedAt !== null || monthOfDate(tx.date) !== monthKey) {
      continue;
    }
    const sourceWallet = walletsById.get(tx.walletId);
    if (sourceWallet === undefined) {
      continue;
    }

    switch (tx.kind) {
      case 'transfer': {
        if (tx.targetWalletId === null) {
          break;
        }
        const targetWallet = walletsById.get(tx.targetWalletId);
        if (targetWallet === undefined) {
          break;
        }
        const srcWealth = getWealthContainer(sourceWallet);
        const dstWealth = getWealthContainer(targetWallet);
        // Internal Savings <-> Investment (or On-Budget <-> On-Budget) never change NetSavings_M.
        if (srcWealth !== null && dstWealth !== null) {
          break;
        }
        if (srcWealth === null && dstWealth !== null) {
          txIds.push(tx.id);
          signedSumPaisa = addPaisa(signedSumPaisa, tx.totalAmountPaisa);
        } else if (srcWealth !== null && dstWealth === null) {
          txIds.push(tx.id);
          signedSumPaisa = subPaisa(signedSumPaisa, tx.totalAmountPaisa);
        }
        break;
      }
      case 'income': {
        if (getWealthContainer(sourceWallet) !== null) {
          txIds.push(tx.id);
          signedSumPaisa = addPaisa(signedSumPaisa, tx.totalAmountPaisa);
        }
        break;
      }
      case 'expense': {
        if (getWealthContainer(sourceWallet) !== null) {
          txIds.push(tx.id);
          signedSumPaisa = subPaisa(signedSumPaisa, tx.totalAmountPaisa);
        }
        break;
      }
      case 'debt_movement': {
        if (getWealthContainer(sourceWallet) === null) {
          break;
        }
        const debtEntry =
          tx.sourceDebtEntryId !== null ? debtEntriesById.get(tx.sourceDebtEntryId) : undefined;
        const contact = debtEntry !== undefined ? contactsById.get(debtEntry.contactId) : undefined;
        if (debtEntry === undefined || contact === undefined) {
          break;
        }
        if (
          contact.direction === 'payable' &&
          debtEntry.eventType === 'repayment' &&
          tx.totalAmountPaisa < 0
        ) {
          txIds.push(tx.id);
          signedSumPaisa = addPaisa(signedSumPaisa, tx.totalAmountPaisa);
          break;
        }
        if (
          contact.direction === 'receivable' &&
          debtEntry.eventType === 'repayment' &&
          tx.totalAmountPaisa > 0
        ) {
          const counts = debtEntry.countsTowardMonthlySavings ?? defaultIncludeDirect;
          if (counts) {
            txIds.push(tx.id);
            signedSumPaisa = addPaisa(signedSumPaisa, tx.totalAmountPaisa);
          }
        }
        break;
      }
      case 'balance_adjustment':
        break;
    }
  }

  return { txIds, signedSumPaisa };
}

function collectMonthlyIncomeAndExpenseIds(
  snapshot: AccountingSnapshot,
  monthKey: MonthKey,
): {
  incomeTxIds: string[];
  incomeSumPaisa: Paisa;
  monthExpenseTxIds: Map<MonthKey, string[]>;
} {
  const walletsById = new Map<string, Wallet>();
  for (const w of snapshot.wallets) {
    if (w.deletedAt === null) {
      walletsById.set(w.id, w);
    }
  }

  const incomeTxIds: string[] = [];
  let incomeSumPaisa: Paisa = 0;
  const monthExpenseTxIds = new Map<MonthKey, string[]>();

  for (const tx of snapshot.transactions) {
    if (tx.deletedAt !== null) {
      continue;
    }
    const wallet = walletsById.get(tx.walletId);
    if (wallet === undefined) {
      continue;
    }
    const mk = monthOfDate(tx.date);
    if (tx.kind === 'income' && mk === monthKey) {
      incomeTxIds.push(tx.id);
      incomeSumPaisa = addPaisa(incomeSumPaisa, tx.totalAmountPaisa);
    } else if (tx.kind === 'expense' && wallet.isOnBudget) {
      const list = monthExpenseTxIds.get(mk);
      if (list !== undefined) {
        list.push(tx.id);
      } else {
        monthExpenseTxIds.set(mk, [tx.id]);
      }
    }
  }

  return { incomeTxIds, incomeSumPaisa, monthExpenseTxIds };
}

/**
 * Single-pass Analytics ViewModel built exclusively from Phase 3 `computeFullAccountingState`.
 * Zero duplicated accounting math; exposes explicit reconciliation deltas vs the KPI strip.
 */
export function buildAnalyticsViewModel(
  snapshot: AccountingSnapshot,
  monthKey: MonthKey,
  todayLocalDate: LocalDate,
): AnalyticsViewModel {
  const full = computeFullAccountingState(snapshot, monthKey, { todayLocalDate });
  const { cashflow, analytics, trend6M, trend12M } = full;

  const { incomeTxIds, incomeSumPaisa, monthExpenseTxIds } = collectMonthlyIncomeAndExpenseIds(
    snapshot,
    monthKey,
  );
  const currentExpenseTxIds = monthExpenseTxIds.get(monthKey) ?? [];
  const savingsFlow = collectMonthlySavingsFlowTxIds(snapshot, monthKey);

  const cashflowBars: readonly CashflowBarItem[] = [
    {
      metric: 'income',
      label: 'Total Income',
      amountPaisa: cashflow.totalIncomePaisa,
      transactionIds: incomeTxIds,
    },
    {
      metric: 'expense',
      label: 'On-Budget Expense',
      amountPaisa: cashflow.onBudgetExpensePaisa,
      transactionIds: currentExpenseTxIds,
    },
    {
      metric: 'savings',
      label: 'Net Savings',
      amountPaisa: cashflow.savings.netSavingsPaisa,
      transactionIds: savingsFlow.txIds,
    },
  ];

  const categorySum = sumPaisa(analytics.categoryBreakdown.map((c) => c.amountPaisa));
  const walletSum = sumPaisa(analytics.walletSpending.map((w) => w.amountPaisa));
  const dailySum = sumPaisa(analytics.dailyTrend.map((d) => d.amountPaisa));

  const categorySumDeltaPaisa = subPaisa(categorySum, cashflow.onBudgetExpensePaisa);
  const essentialWantDeltaPaisa = subPaisa(
    analytics.essentialVsWant.totalPaisa,
    cashflow.onBudgetExpensePaisa,
  );
  const walletSpendingDeltaPaisa = subPaisa(walletSum, cashflow.onBudgetExpensePaisa);
  const dailyTrendDeltaPaisa = subPaisa(dailySum, cashflow.onBudgetExpensePaisa);
  const incomeDeltaPaisa = subPaisa(incomeSumPaisa, cashflow.totalIncomePaisa);
  const savingsBarSignedDeltaPaisa = subPaisa(
    savingsFlow.signedSumPaisa,
    cashflow.savings.netSavingsPaisa,
  );
  const savingsConservationDriftPaisa = cashflow.conservation.reconciliationDriftPaisa;

  const hasAnyMismatch =
    categorySumDeltaPaisa !== 0 ||
    essentialWantDeltaPaisa !== 0 ||
    walletSpendingDeltaPaisa !== 0 ||
    dailyTrendDeltaPaisa !== 0 ||
    incomeDeltaPaisa !== 0 ||
    savingsBarSignedDeltaPaisa !== 0 ||
    savingsConservationDriftPaisa !== 0;

  const dailyReferenceKind: 'limit' | 'average' =
    analytics.dailyLimitLinePaisa !== null ? 'limit' : 'average';
  const dailyReferenceLinePaisa = analytics.dailyLimitLinePaisa ?? analytics.dailyAverageLinePaisa;

  const microLeakageTxIds = computeMicroLeakageTxIds(analytics.microLeakage);
  const spikeDays = analytics.dailyTrend.filter((d) => d.isSpike);

  const isMonthEmpty =
    cashflow.onBudgetExpensePaisa === 0 &&
    cashflow.totalIncomePaisa === 0 &&
    cashflow.savings.savedThisMonthPaisa === 0 &&
    cashflow.savings.withdrawnThisMonthPaisa === 0;

  const hasAnyHistoricalData = trend12M.points.some(
    (p) =>
      p.onBudgetExpensePaisa > 0 ||
      p.totalIncomePaisa > 0 ||
      p.savedThisMonthPaisa > 0 ||
      p.withdrawnThisMonthPaisa > 0 ||
      p.cumulativeLiquidSavingsPaisa !== 0 ||
      p.cumulativeInvestmentsPaisa !== 0,
  );

  return {
    monthKey,
    kpis: {
      monthKey,
      openingRolloverPaisa: cashflow.openingRolloverPaisa,
      introducedOpeningBalancePaisa: cashflow.introducedOpeningBalancePaisa,
      totalIncomePaisa: cashflow.totalIncomePaisa,
      onBudgetIncomePaisa: cashflow.onBudgetIncomePaisa,
      offBudgetIncomePaisa: cashflow.offBudgetIncomePaisa,
      onBudgetExpensePaisa: cashflow.onBudgetExpensePaisa,
      netSavingsPaisa: cashflow.savings.netSavingsPaisa,
      savedThisMonthPaisa: cashflow.savings.savedThisMonthPaisa,
      withdrawnThisMonthPaisa: cashflow.savings.withdrawnThisMonthPaisa,
      savingsRatePercent: cashflow.savings.savingsRatePercent,
      closingOnBudgetBalancePaisa: cashflow.closingOnBudgetBalancePaisa,
      momComparison: analytics.momComparison,
    },
    receiptCount: analytics.receiptCount,
    categoryBreakdown: analytics.categoryBreakdown,
    dailyTrend: analytics.dailyTrend,
    dailyReferenceKind,
    dailyReferenceLabel: dailyReferenceKind === 'limit' ? 'Daily Limit' : 'Daily Avg',
    dailyReferenceLinePaisa,
    spikeDays,
    cashflowBars,
    walletSpending: analytics.walletSpending,
    essentialVsWant: analytics.essentialVsWant,
    microLeakage: analytics.microLeakage,
    microLeakageTxIds,
    top5Expenses: analytics.top5Expenses,
    consecutiveOverspendCallouts: analytics.consecutiveOverspendCallouts,
    momComparison: analytics.momComparison,
    trend6M: trend6M.points,
    trend12M: trend12M.points,
    monthExpenseTxIds,
    reconciliation: {
      categorySumDeltaPaisa,
      essentialWantDeltaPaisa,
      walletSpendingDeltaPaisa,
      dailyTrendDeltaPaisa,
      incomeDeltaPaisa,
      savingsBarSignedDeltaPaisa,
      savingsConservationDriftPaisa,
      hasAnyMismatch,
    },
    isMonthEmpty,
    hasAnyHistoricalData,
  };
}

/**
 * Resolves the Category Donut chart series for top-level Parents or a drilled Parent's
 * Sub-Categories. Gracefully falls back to top-level Parents if `activeParentId` disappeared
 * after an edit/delete/month switch.
 */
export function buildCategoryDonutSeries(
  categoryBreakdown: readonly CategoryBreakdownNode[],
  activeParentId: string | null,
): CategoryDonutSeries {
  if (activeParentId !== null) {
    const parent = categoryBreakdown.find((node) => node.categoryId === activeParentId);
    if (parent !== undefined && parent.children.length > 0) {
      return {
        level: 'sub',
        activeParentId: parent.categoryId,
        activeParentName: parent.name,
        slices: parent.children.map((child) => ({
          id: child.subCategoryId,
          name: child.name,
          amountPaisa: child.amountPaisa,
          percentOfExpense: child.percentOfExpense,
          lineCount: child.lineCount,
          transactionIds: child.transactionIds,
        })),
      };
    }
  }

  return {
    level: 'parent',
    activeParentId: null,
    activeParentName: null,
    slices: categoryBreakdown.map((node) => ({
      id: node.categoryId,
      name: node.name,
      amountPaisa: node.amountPaisa,
      percentOfExpense: node.percentOfExpense,
      lineCount: node.lineCount,
      transactionIds: node.transactionIds,
    })),
  };
}

function anyTransactionIsSplit(
  txIds: readonly string[],
  txById: ReadonlyMap<string, Transaction>,
): boolean {
  for (const id of txIds) {
    if (txById.get(id)?.isSplit === true) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves a minimal `DrillDownKey` live against the current reactive `AnalyticsViewModel`.
 * Returns `null` when the slice/bar/receipt no longer exists or has 0 transactions so the
 * drill-down panel auto-closes cleanly after delete/undo/edit/month switch.
 */
export function resolveDrillDownSelection(
  key: DrillDownKey | null,
  vm: AnalyticsViewModel,
  txById: ReadonlyMap<string, Transaction>,
): ResolvedDrillDown | null {
  if (key === null) {
    return null;
  }

  switch (key.kind) {
    case 'category_parent': {
      const node = vm.categoryBreakdown.find((c) => c.categoryId === key.categoryId);
      if (node === undefined || node.transactionIds.length === 0) {
        return null;
      }
      return {
        key,
        title: node.name,
        subtitle: 'Parent category (line-item total)',
        sliceAmountPaisa: node.amountPaisa,
        transactionIds: node.transactionIds,
        containsSplits: anyTransactionIsSplit(node.transactionIds, txById),
        lineCount: node.lineCount,
      };
    }
    case 'category_sub': {
      const parent = vm.categoryBreakdown.find((c) => c.categoryId === key.parentId);
      const child = parent?.children.find((s) => s.subCategoryId === key.subCategoryId);
      if (parent === undefined || child === undefined || child.transactionIds.length === 0) {
        return null;
      }
      return {
        key,
        title: `${parent.name} › ${child.name}`,
        subtitle: 'Sub-category (line-item total)',
        sliceAmountPaisa: child.amountPaisa,
        transactionIds: child.transactionIds,
        containsSplits: anyTransactionIsSplit(child.transactionIds, txById),
        lineCount: child.lineCount,
      };
    }
    case 'daily_point': {
      const point = vm.dailyTrend.find((d) => d.date === key.date);
      if (point === undefined || point.transactionIds.length === 0) {
        return null;
      }
      return {
        key,
        title: point.isSpike
          ? `Day ${String(point.dayOfMonth)} (Spike)`
          : `Day ${String(point.dayOfMonth)}`,
        subtitle: point.date,
        sliceAmountPaisa: point.amountPaisa,
        transactionIds: point.transactionIds,
        containsSplits: false,
      };
    }
    case 'cashflow_bar': {
      const bar = vm.cashflowBars.find((b) => b.metric === key.metric);
      if (bar === undefined || bar.transactionIds.length === 0) {
        return null;
      }
      const subtitle =
        key.metric === 'income'
          ? 'On-Budget + direct Off-Budget income'
          : key.metric === 'expense'
            ? 'On-Budget expenses'
            : 'Net Savings cashflows (excludes internal Savings ↔ Investments moves)';
      return {
        key,
        title: bar.label,
        subtitle,
        sliceAmountPaisa: bar.amountPaisa,
        transactionIds: bar.transactionIds,
        containsSplits: false,
      };
    }
    case 'wallet': {
      const wallet = vm.walletSpending.find((w) => w.walletId === key.walletId);
      if (wallet === undefined || wallet.transactionIds.length === 0) {
        return null;
      }
      return {
        key,
        title: wallet.name,
        subtitle: 'On-Budget wallet spending (receipt-level)',
        sliceAmountPaisa: wallet.amountPaisa,
        transactionIds: wallet.transactionIds,
        containsSplits: false,
      };
    }
    case 'goal_month': {
      const point = vm.trend12M.find((p) => p.monthKey === key.monthKey);
      const txIds = vm.monthExpenseTxIds.get(key.monthKey) ?? [];
      if (point === undefined || txIds.length === 0) {
        return null;
      }
      const meta = classifyGoalBarStatus(point.goalBarStatus);
      return {
        key,
        title: `${key.monthKey} · ${meta.shortLabel}`,
        subtitle: meta.label,
        sliceAmountPaisa: point.onBudgetExpensePaisa,
        transactionIds: txIds,
        containsSplits: false,
        ...(key.monthKey !== vm.monthKey ? { jumpToMonthKey: key.monthKey } : {}),
      };
    }
    case 'waste_bucket': {
      if (key.bucket === 'essential') {
        if (vm.essentialVsWant.essentialTransactionIds.length === 0) {
          return null;
        }
        return {
          key,
          title: 'Essential Expenses',
          subtitle: 'Line-item split total',
          sliceAmountPaisa: vm.essentialVsWant.essentialPaisa,
          transactionIds: vm.essentialVsWant.essentialTransactionIds,
          containsSplits: anyTransactionIsSplit(vm.essentialVsWant.essentialTransactionIds, txById),
        };
      }
      if (key.bucket === 'want') {
        if (vm.essentialVsWant.wantTransactionIds.length === 0) {
          return null;
        }
        return {
          key,
          title: 'Want Expenses',
          subtitle: 'Line-item split total',
          sliceAmountPaisa: vm.essentialVsWant.wantPaisa,
          transactionIds: vm.essentialVsWant.wantTransactionIds,
          containsSplits: anyTransactionIsSplit(vm.essentialVsWant.wantTransactionIds, txById),
        };
      }
      if (vm.microLeakageTxIds.length === 0) {
        return null;
      }
      return {
        key,
        title: 'Micro-Leakage Items',
        subtitle:
          vm.microLeakage.mode === 'want_only'
            ? 'Want-only line items within threshold'
            : 'All expense line items within threshold',
        sliceAmountPaisa: vm.microLeakage.totalPaisa,
        transactionIds: vm.microLeakageTxIds,
        containsSplits: anyTransactionIsSplit(vm.microLeakageTxIds, txById),
        lineCount: vm.microLeakage.lineCount,
      };
    }
    case 'top_expense': {
      const item = vm.top5Expenses.find((e) => e.transactionId === key.transactionId);
      if (item === undefined) {
        return null;
      }
      return {
        key,
        title: item.note ?? 'Biggest Expense Receipt',
        subtitle: `${item.date} · Receipt-level total`,
        sliceAmountPaisa: item.amountPaisa,
        transactionIds: [item.transactionId],
        containsSplits: false,
      };
    }
    case 'overspend_callout': {
      const callout = vm.consecutiveOverspendCallouts.find(
        (c) => c.subCategoryId === key.subCategoryId,
      );
      if (callout === undefined) {
        return null;
      }
      let txIds: readonly string[] = [];
      for (const parent of vm.categoryBreakdown) {
        const match = parent.children.find((s) => s.subCategoryId === key.subCategoryId);
        if (match !== undefined) {
          txIds = match.transactionIds;
          break;
        }
      }
      if (txIds.length === 0) {
        return null;
      }
      return {
        key,
        title: `${callout.name} (${String(callout.consecutiveMonths)} mo overspend)`,
        subtitle: 'Current-month sub-category line items',
        sliceAmountPaisa: callout.latestSpentPaisa,
        transactionIds: txIds,
        containsSplits: anyTransactionIsSplit(txIds, txById),
      };
    }
  }
}

/**
 * Selects exact `IndexedTransaction` rows matching `transactionIds`, preserving the
 * pre-sorted descending timeline order inside `HistorySearchIndex`.
 */
export function selectDrillDownRows(
  transactionIds: readonly string[],
  index: HistorySearchIndex,
): DrillDownRowsResult {
  const idSet = new Set(transactionIds);
  const items: IndexedTransaction[] = [];
  let receiptHeaderTotalPaisa: Paisa = 0;
  let hasSplitReceipts = false;

  for (const item of index.items) {
    if (!idSet.has(item.transaction.id)) {
      continue;
    }
    items.push(item);
    receiptHeaderTotalPaisa = addPaisa(receiptHeaderTotalPaisa, item.transaction.totalAmountPaisa);
    if (item.transaction.isSplit) {
      hasSplitReceipts = true;
    }
  }

  return {
    items,
    receiptHeaderTotalPaisa,
    hasSplitReceipts,
  };
}

/**
 * Persists Micro-Leakage mode & threshold onto the synced `appPreferences` singleton.
 */
export async function updateMicroLeakagePreferences(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  patch: {
    microLeakageThresholdPaisa?: Paisa;
    microLeakageMode?: AppPreferences['microLeakageMode'];
  },
): Promise<AppPreferences> {
  const nextPatch: Partial<
    Pick<AppPreferences, 'microLeakageThresholdPaisa' | 'microLeakageMode'>
  > = {};

  if (patch.microLeakageThresholdPaisa !== undefined) {
    const safe = assertSafePaisa(patch.microLeakageThresholdPaisa, 'Micro-leakage threshold');
    if (safe < 0) {
      throw new Error('Micro-leakage threshold cannot be negative.');
    }
    nextPatch.microLeakageThresholdPaisa = safe;
  }

  if (patch.microLeakageMode !== undefined) {
    nextPatch.microLeakageMode = patch.microLeakageMode;
  }

  return upsertAppPreferences(outbox, db, nextPatch);
}

import type {
  CategoryBreakdownNode,
  ConsecutiveOverspendCallout,
  DailyTrendPoint,
  GoalBarStatus,
  MicroLeakageSummary,
  MomComparison,
  MultiMonthTrendPoint,
  TopExpenseItem,
  WalletSpendingItem,
} from '../../../shared/accounting/types';
import type { LocalDate, MonthKey } from '../../../shared/calendar';
import type { Paisa } from '../../../shared/money';
import type { IndexedTransaction } from '../history/history-filter';

export type TrendWindow = 6 | 12;

export type GoalBarTone = 'emerald' | 'rose' | 'blue' | 'amber' | 'slate';

export interface GoalBarVisualMeta {
  readonly status: GoalBarStatus;
  readonly label: string;
  readonly shortLabel: string;
  readonly tone: GoalBarTone;
  readonly hasBalanceIcon: boolean;
}

/**
 * Minimal selection descriptor stored in React state (never snapshots totals or txIds).
 * All totals, labels, and matching transactionIds are re-derived live from the reactive
 * AnalyticsViewModel on every render so edits, deletes, and undo toasts stay exact.
 */
export type DrillDownKey =
  | { readonly kind: 'category_parent'; readonly categoryId: string }
  | { readonly kind: 'category_sub'; readonly parentId: string; readonly subCategoryId: string }
  | { readonly kind: 'daily_point'; readonly date: LocalDate }
  | {
      readonly kind: 'cashflow_bar';
      readonly metric: 'income' | 'expense' | 'savings';
      readonly monthKey: MonthKey;
    }
  | { readonly kind: 'wallet'; readonly walletId: string }
  | { readonly kind: 'goal_month'; readonly monthKey: MonthKey }
  | { readonly kind: 'waste_bucket'; readonly bucket: 'essential' | 'want' | 'micro_leakage' }
  | { readonly kind: 'top_expense'; readonly transactionId: string }
  | { readonly kind: 'overspend_callout'; readonly subCategoryId: string };

export interface ResolvedDrillDown {
  readonly key: DrillDownKey;
  readonly title: string;
  readonly subtitle: string;
  readonly sliceAmountPaisa: Paisa;
  readonly transactionIds: readonly string[];
  readonly containsSplits: boolean;
  readonly lineCount?: number;
  readonly jumpToMonthKey?: MonthKey;
}

export interface DrillDownRowsResult {
  readonly items: readonly IndexedTransaction[];
  readonly receiptHeaderTotalPaisa: Paisa;
  readonly hasSplitReceipts: boolean;
}

export interface AnalyticsKpiStripData {
  readonly monthKey: MonthKey;
  readonly openingRolloverPaisa: Paisa;
  readonly introducedOpeningBalancePaisa: Paisa;
  readonly totalIncomePaisa: Paisa;
  readonly onBudgetIncomePaisa: Paisa;
  readonly offBudgetIncomePaisa: Paisa;
  readonly onBudgetExpensePaisa: Paisa;
  readonly netSavingsPaisa: Paisa;
  readonly savedThisMonthPaisa: Paisa;
  readonly withdrawnThisMonthPaisa: Paisa;
  readonly savingsRatePercent: number;
  readonly closingOnBudgetBalancePaisa: Paisa;
  readonly momComparison: MomComparison;
}

export interface CashflowBarItem {
  readonly metric: 'income' | 'expense' | 'savings';
  readonly label: string;
  readonly amountPaisa: Paisa;
  readonly transactionIds: readonly string[];
}

export interface AnalyticsReconciliationCheck {
  readonly categorySumDeltaPaisa: Paisa;
  readonly essentialWantDeltaPaisa: Paisa;
  readonly walletSpendingDeltaPaisa: Paisa;
  readonly dailyTrendDeltaPaisa: Paisa;
  readonly incomeDeltaPaisa: Paisa;
  readonly savingsBarSignedDeltaPaisa: Paisa;
  readonly savingsConservationDriftPaisa: Paisa;
  readonly hasAnyMismatch: boolean;
}

export interface CategoryDonutSlice {
  readonly id: string;
  readonly name: string;
  readonly amountPaisa: Paisa;
  readonly percentOfExpense: number;
  readonly lineCount: number;
  readonly transactionIds: readonly string[];
}

export interface CategoryDonutSeries {
  readonly level: 'parent' | 'sub';
  readonly activeParentId: string | null;
  readonly activeParentName: string | null;
  readonly slices: readonly CategoryDonutSlice[];
}

export interface MomBadgeCopy {
  readonly text: string;
  readonly tone: 'emerald' | 'rose' | 'neutral';
  readonly direction: 'up' | 'down' | 'flat';
}

export interface AnalyticsViewModel {
  readonly monthKey: MonthKey;
  readonly kpis: AnalyticsKpiStripData;
  readonly receiptCount: number;
  readonly categoryBreakdown: readonly CategoryBreakdownNode[];
  readonly dailyTrend: readonly DailyTrendPoint[];
  readonly dailyReferenceKind: 'limit' | 'average';
  readonly dailyReferenceLabel: string;
  readonly dailyReferenceLinePaisa: Paisa;
  readonly spikeDays: readonly DailyTrendPoint[];
  readonly cashflowBars: readonly CashflowBarItem[];
  readonly walletSpending: readonly WalletSpendingItem[];
  readonly essentialVsWant: {
    readonly totalPaisa: Paisa;
    readonly essentialPaisa: Paisa;
    readonly wantPaisa: Paisa;
    readonly essentialPercent: number;
    readonly wantPercent: number;
    readonly essentialTransactionIds: readonly string[];
    readonly wantTransactionIds: readonly string[];
  };
  readonly microLeakage: MicroLeakageSummary;
  readonly microLeakageTxIds: readonly string[];
  readonly top5Expenses: readonly TopExpenseItem[];
  readonly consecutiveOverspendCallouts: readonly ConsecutiveOverspendCallout[];
  readonly momComparison: MomComparison;
  readonly trend6M: readonly MultiMonthTrendPoint[];
  readonly trend12M: readonly MultiMonthTrendPoint[];
  readonly monthExpenseTxIds: ReadonlyMap<MonthKey, readonly string[]>;
  readonly reconciliation: AnalyticsReconciliationCheck;
  readonly isMonthEmpty: boolean;
  readonly hasAnyHistoricalData: boolean;
}

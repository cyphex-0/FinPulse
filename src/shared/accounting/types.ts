import type { LocalDate, MonthKey } from '../calendar';
import type { Paisa } from '../money';
import type {
  AppPreferences,
  Category,
  CategoryReallocation,
  Contact,
  DebtEntry,
  MonthlyGoal,
  RecurringOccurrence,
  RecurringRule,
  SavingsGoal,
  Transaction,
  TransactionSplit,
  TuitionStudent,
  Wallet,
} from '../schema';

export type AccountingPreferencesInput = Pick<
  AppPreferences,
  'microLeakageThresholdPaisa' | 'microLeakageMode' | 'includeDirectRepaymentsInMonthlySavings'
>;

export interface AccountingSnapshot {
  readonly wallets: readonly Wallet[];
  readonly categories: readonly Category[];
  readonly transactions: readonly Transaction[];
  readonly transactionSplits: readonly TransactionSplit[];
  readonly recurringRules: readonly RecurringRule[];
  readonly recurringOccurrences: readonly RecurringOccurrence[];
  readonly tuitionStudents: readonly TuitionStudent[];
  readonly contacts: readonly Contact[];
  readonly debtEntries: readonly DebtEntry[];
  readonly monthlyGoals: readonly MonthlyGoal[];
  readonly savingsGoals: readonly SavingsGoal[];
  readonly categoryReallocations: readonly CategoryReallocation[];
  readonly preferences?: Partial<AccountingPreferencesInput>;
}

export interface AccountingClockOptions {
  readonly todayLocalDate: LocalDate;
}

export type BalanceAsOf =
  | { readonly kind: 'month'; readonly monthKey: MonthKey }
  | { readonly kind: 'date'; readonly localDate: LocalDate };

export interface WalletBalance {
  readonly walletId: string;
  readonly name: string;
  readonly isOnBudget: boolean;
  readonly containerType: Wallet['containerType'];
  readonly isArchived: boolean;
  readonly openingBalancePaisa: Paisa;
  readonly openingEffectiveDate: LocalDate;
  readonly balancePaisa: Paisa;
}

export interface ContactDebtBalance {
  readonly contactId: string;
  readonly name: string;
  readonly direction: Contact['direction'];
  readonly isArchived: boolean;
  readonly dueDate: LocalDate | null;
  readonly outstandingPaisa: Paisa;
  readonly isSettled: boolean;
}

export interface NetWorthSummary {
  readonly asOfDate: LocalDate;
  readonly walletBalances: readonly WalletBalance[];
  readonly onBudgetTotalPaisa: Paisa;
  readonly offBudgetTotalPaisa: Paisa;
  readonly liquidSavingsBalancePaisa: Paisa;
  readonly investmentsBalancePaisa: Paisa;
  readonly totalWealthSavingsPaisa: Paisa;
  readonly baseNetWorthPaisa: Paisa;
  readonly contactBalances: readonly ContactDebtBalance[];
  readonly totalReceivablesOutstandingPaisa: Paisa;
  readonly totalPayablesOutstandingPaisa: Paisa;
  readonly netWorthWithDebtPaisa: Paisa;
}

export interface LendingOutflowBreakdown {
  readonly receivableLoansGivenPaisa: Paisa;
  readonly receivableRepaymentsReceivedPaisa: Paisa;
  readonly payableBorrowingsReceivedPaisa: Paisa;
  readonly payableRepaymentsPaidPaisa: Paisa;
  readonly unlinkedDebtMovementOutflowPaisa: Paisa;
}

export interface SavingsFlowBreakdown {
  readonly transfersToLiquidSavingsPaisa: Paisa;
  readonly transfersToInvestmentsPaisa: Paisa;
  readonly offBudgetIncomeToLiquidSavingsPaisa: Paisa;
  readonly offBudgetIncomeToInvestmentsPaisa: Paisa;
  readonly includedDirectRepaymentsToLiquidSavingsPaisa: Paisa;
  readonly includedDirectRepaymentsToInvestmentsPaisa: Paisa;
  readonly savedIntoLiquidSavingsPaisa: Paisa;
  readonly savedIntoInvestmentsPaisa: Paisa;
  readonly savedThisMonthPaisa: Paisa;

  readonly transfersFromLiquidSavingsPaisa: Paisa;
  readonly transfersFromInvestmentsPaisa: Paisa;
  readonly payableRepaymentsFromLiquidSavingsPaisa: Paisa;
  readonly payableRepaymentsFromInvestmentsPaisa: Paisa;
  readonly offBudgetChargesFromLiquidSavingsPaisa: Paisa;
  readonly offBudgetChargesFromInvestmentsPaisa: Paisa;
  readonly withdrawnFromLiquidSavingsPaisa: Paisa;
  readonly withdrawnFromInvestmentsPaisa: Paisa;
  readonly withdrawnThisMonthPaisa: Paisa;

  readonly netSavingsPaisa: Paisa;
  readonly savingsRatePercent: number;
  readonly excludedDirectRepaymentsToOffBudgetPaisa: Paisa;
  readonly internalWealthTransfersPaisa: Paisa;
  readonly liquidSavingsAdjustmentsPaisa: Paisa;
  readonly investmentsAdjustmentsPaisa: Paisa;
  readonly offBudgetBalanceAdjustmentsPaisa: Paisa;
  readonly otherOffBudgetDebtDeltaPaisa: Paisa;
}

export interface SavingsConservationCheck {
  readonly openingTotalWealthPaisa: Paisa;
  readonly cumulativeNetSavingsPaisa: Paisa;
  readonly cumulativeExcludedDirectRepaymentsPaisa: Paisa;
  readonly cumulativeOffBudgetBalanceAdjustmentsPaisa: Paisa;
  readonly cumulativeOtherOffBudgetDebtDeltaPaisa: Paisa;
  readonly expectedTotalWealthSavingsPaisa: Paisa;
  readonly actualTotalWealthSavingsPaisa: Paisa;
  readonly reconciliationDriftPaisa: Paisa;
}

export interface MonthlyCashflowAndSavings {
  readonly monthKey: MonthKey;
  readonly openingRolloverPaisa: Paisa;
  readonly introducedOpeningBalancePaisa: Paisa;
  readonly onBudgetIncomePaisa: Paisa;
  readonly offBudgetIncomePaisa: Paisa;
  readonly totalIncomePaisa: Paisa;
  readonly onBudgetExpensePaisa: Paisa;
  readonly netTransfersToOffBudgetPaisa: Paisa;
  readonly netLendingOutflowPaisa: Paisa;
  readonly lendingBreakdown: LendingOutflowBreakdown;
  readonly onBudgetBalanceAdjustmentsPaisa: Paisa;
  readonly closingOnBudgetBalancePaisa: Paisa;
  readonly liquidSavingsBalancePaisa: Paisa;
  readonly investmentsBalancePaisa: Paisa;
  readonly totalWealthSavingsPaisa: Paisa;
  readonly savings: SavingsFlowBreakdown;
  readonly conservation: SavingsConservationCheck;
}

export interface SavingsLedgerRow {
  readonly monthKey: MonthKey;
  readonly totalIncomePaisa: Paisa;
  readonly savedThisMonthPaisa: Paisa;
  readonly withdrawnThisMonthPaisa: Paisa;
  readonly netSavingsPaisa: Paisa;
  readonly savingsRatePercent: number;
  readonly savedIntoLiquidSavingsPaisa: Paisa;
  readonly savedIntoInvestmentsPaisa: Paisa;
  readonly withdrawnFromLiquidSavingsPaisa: Paisa;
  readonly withdrawnFromInvestmentsPaisa: Paisa;
  readonly endingLiquidSavingsBalancePaisa: Paisa;
  readonly endingInvestmentsBalancePaisa: Paisa;
  readonly endingTotalWealthSavingsPaisa: Paisa;
}

export interface ReservedBillItem {
  readonly occurrenceId: string | null;
  readonly ruleId: string;
  readonly title: string;
  readonly cycleKey: string;
  readonly scheduledDate: LocalDate;
  readonly amountPaisa: Paisa;
  readonly mode: RecurringRule['mode'];
  readonly isVirtual: boolean;
}

export interface OverdueBillItem {
  readonly occurrenceId: string;
  readonly ruleId: string;
  readonly title: string;
  readonly cycleKey: string;
  readonly scheduledDate: LocalDate;
  readonly amountPaisa: Paisa;
  readonly mode: RecurringRule['mode'];
}

export interface SafeToSpendSummary {
  readonly monthKey: MonthKey;
  readonly onBudgetBalancePaisa: Paisa;
  readonly unpaidReservedFixedBillsPaisa: Paisa;
  readonly safeToSpendPaisa: Paisa;
  readonly reservedBills: readonly ReservedBillItem[];
  readonly overduePriorMonthBills: readonly OverdueBillItem[];
}

export type PriorMonthOverspendStatus =
  'none' | 'on_track' | 'neutralized' | 'partial' | 'unadjusted' | 'pending_review' | 'expired';

export interface OverspendBadgeDescriptor {
  readonly overspentAmountPaisa: Paisa;
  readonly status: PriorMonthOverspendStatus;
  readonly neutralizedInMonth: MonthKey | null;
  readonly neutralizedAmountPaisa: Paisa;
}

export type SpendingAlertTier = 'no_limit' | 'on_track' | 'warning' | 'overspent';

export interface MonthlySpendingLimitSummary {
  readonly monthKey: MonthKey;
  readonly baseSpendingLimitPaisa: Paisa | null;
  readonly savingsTargetPaisa: Paisa | null;
  readonly neutralizationMode: MonthlyGoal['neutralizationMode'];
  readonly carriedOverspendFromPrevPaisa: Paisa;
  readonly absorbedOverflowPaisa: Paisa;
  readonly effectiveLimitPaisa: Paisa | null;
  readonly onBudgetExpensePaisa: Paisa;
  readonly rawOverspendPaisa: Paisa;
  readonly remainingBudgetPaisa: Paisa | null;
  readonly remainingDays: number;
  readonly safeDailySpendPaisa: Paisa | null;
  readonly limitUsagePercent: number | null;
  readonly alertTier: SpendingAlertTier;
  readonly overspendBadge: OverspendBadgeDescriptor;
}

export interface BudgetStreaksSummary {
  readonly evaluatedThroughMonth: MonthKey | null;
  readonly withinSpendingLimitStreak: number;
  readonly metSavingsTargetStreak: number;
}

export interface SpendingLimitsAndStreaksResult {
  readonly currentLimit: MonthlySpendingLimitSummary;
  readonly streaks: BudgetStreaksSummary;
}

export interface EmergencyRunwaySummary {
  readonly monthKey: MonthKey;
  readonly liquidSavingsBalancePaisa: Paisa;
  readonly totalWealthSavingsPaisa: Paisa;
  readonly sampleMonths: readonly MonthKey[];
  readonly avgMonthlyEssentialExpensePaisa: Paisa | null;
  readonly runwayMonths: number | null;
  readonly totalWealthRunwayMonths: number | null;
}

export interface SinkingFundItem {
  readonly goalId: string;
  readonly name: string;
  readonly targetAmountPaisa: Paisa;
  readonly allocatedAmountPaisa: Paisa;
  readonly remainingNeededPaisa: Paisa;
  readonly targetDate: LocalDate | null;
  readonly remainingMonths: number | null;
  readonly monthlyRequiredPaisa: Paisa | null;
  readonly progressPercent: number;
  readonly icon: string;
  readonly color: string;
  readonly sortOrder: number;
}

export interface SinkingFundsSummary {
  readonly monthKey: MonthKey;
  readonly liquidSavingsBalancePaisa: Paisa;
  readonly totalAllocatedPaisa: Paisa;
  readonly unallocatedSavingsPaisa: Paisa;
  readonly isOverAllocated: boolean;
  readonly overAllocatedAmountPaisa: Paisa;
  readonly goals: readonly SinkingFundItem[];
}

export interface ExpandedExpenseLine {
  readonly transactionId: string;
  readonly splitId: string | null;
  readonly date: LocalDate;
  readonly walletId: string;
  readonly subCategoryId: string | null;
  readonly amountPaisa: Paisa;
  readonly necessity: Transaction['necessity'];
  readonly tags: readonly string[];
  readonly note: string | null;
}

export interface EffectiveCategoryCap {
  readonly monthKey: MonthKey;
  readonly subCategoryId: string;
  readonly parentCategoryId: string | null;
  readonly name: string;
  readonly baseCapPaisa: Paisa | null;
  readonly incomingReallocationsPaisa: Paisa;
  readonly outgoingReallocationsPaisa: Paisa;
  readonly effectiveCapPaisa: Paisa | null;
  readonly spentPaisa: Paisa;
  readonly isOverspent: boolean;
  readonly overspentAmountPaisa: Paisa;
}

export interface CategoryBreakdownChild {
  readonly subCategoryId: string;
  readonly name: string;
  readonly amountPaisa: Paisa;
  readonly percentOfExpense: number;
  readonly lineCount: number;
  readonly transactionIds: readonly string[];
}

export interface CategoryBreakdownNode {
  readonly categoryId: string;
  readonly name: string;
  readonly amountPaisa: Paisa;
  readonly percentOfExpense: number;
  readonly lineCount: number;
  readonly transactionIds: readonly string[];
  readonly children: readonly CategoryBreakdownChild[];
}

export interface EssentialVsWantSummary {
  readonly totalPaisa: Paisa;
  readonly essentialPaisa: Paisa;
  readonly wantPaisa: Paisa;
  readonly essentialPercent: number;
  readonly wantPercent: number;
  readonly essentialTransactionIds: readonly string[];
  readonly wantTransactionIds: readonly string[];
}

export interface MicroLeakageSummary {
  readonly thresholdPaisa: Paisa;
  readonly mode: AccountingPreferencesInput['microLeakageMode'];
  readonly totalPaisa: Paisa;
  readonly lineCount: number;
  readonly receiptCount: number;
  readonly items: readonly ExpandedExpenseLine[];
}

export interface TopExpenseItem {
  readonly transactionId: string;
  readonly date: LocalDate;
  readonly occurredAt: string;
  readonly walletId: string;
  readonly subCategoryId: string | null;
  readonly isSplit: boolean;
  readonly amountPaisa: Paisa;
  readonly note: string | null;
}

export interface DailyTrendPoint {
  readonly date: LocalDate;
  readonly dayOfMonth: number;
  readonly amountPaisa: Paisa;
  readonly transactionIds: readonly string[];
  readonly isSpike: boolean;
}

export interface WalletSpendingItem {
  readonly walletId: string;
  readonly name: string;
  readonly amountPaisa: Paisa;
  readonly percentOfExpense: number;
  readonly receiptCount: number;
  readonly transactionIds: readonly string[];
}

export interface MomComparison {
  readonly currentMonthKey: MonthKey;
  readonly previousMonthKey: MonthKey;
  readonly currentExpensePaisa: Paisa;
  readonly previousExpensePaisa: Paisa;
  readonly deltaPaisa: Paisa;
  readonly deltaPercent: number | null;
  readonly direction: 'up' | 'down' | 'flat';
}

export interface ConsecutiveOverspendCallout {
  readonly subCategoryId: string;
  readonly name: string;
  readonly consecutiveMonths: number;
  readonly latestEffectiveCapPaisa: Paisa;
  readonly latestSpentPaisa: Paisa;
  readonly months: readonly MonthKey[];
}

export interface MonthlyAnalyticsSummary {
  readonly monthKey: MonthKey;
  readonly totalOnBudgetExpensePaisa: Paisa;
  readonly receiptCount: number;
  readonly categoryBreakdown: readonly CategoryBreakdownNode[];
  readonly categoryCaps: readonly EffectiveCategoryCap[];
  readonly essentialVsWant: EssentialVsWantSummary;
  readonly microLeakage: MicroLeakageSummary;
  readonly top5Expenses: readonly TopExpenseItem[];
  readonly dailyTrend: readonly DailyTrendPoint[];
  readonly dailyAverageLinePaisa: Paisa;
  readonly dailyLimitLinePaisa: Paisa | null;
  readonly walletSpending: readonly WalletSpendingItem[];
  readonly momComparison: MomComparison;
  readonly consecutiveOverspendCallouts: readonly ConsecutiveOverspendCallout[];
}

export type GoalBarStatus =
  | 'on_track'
  | 'neutralized'
  | 'partial'
  | 'unadjusted'
  | 'pending_review'
  | 'over_budget'
  | 'no_limit';

export interface MultiMonthTrendPoint {
  readonly monthKey: MonthKey;
  readonly onBudgetIncomePaisa: Paisa;
  readonly offBudgetIncomePaisa: Paisa;
  readonly totalIncomePaisa: Paisa;
  readonly onBudgetExpensePaisa: Paisa;
  readonly savedThisMonthPaisa: Paisa;
  readonly withdrawnThisMonthPaisa: Paisa;
  readonly netSavingsPaisa: Paisa;
  readonly savingsRatePercent: number;
  readonly cumulativeLiquidSavingsPaisa: Paisa;
  readonly cumulativeInvestmentsPaisa: Paisa;
  readonly cumulativeTotalWealthSavingsPaisa: Paisa;
  readonly goalBarStatus: GoalBarStatus;
}

export interface MultiMonthTrendSummary {
  readonly endMonthKey: MonthKey;
  readonly windowMonths: 6 | 12;
  readonly points: readonly MultiMonthTrendPoint[];
}

export type TuitionStatus = 'PAID' | 'PARTIAL' | 'UNPAID';

export interface TuitionStudentBoardItem {
  readonly studentId: string;
  readonly name: string;
  readonly monthlyFeePaisa: Paisa;
  readonly expectedSalaryDay: number;
  readonly defaultWalletId: string | null;
  readonly receivedPaisa: Paisa;
  readonly remainingPaisa: Paisa;
  readonly status: TuitionStatus;
  readonly linkedTransactionIds: readonly string[];
}

export interface TuitionBoardSummary {
  readonly monthKey: MonthKey;
  readonly students: readonly TuitionStudentBoardItem[];
  readonly expectedTotalPaisa: Paisa;
  readonly receivedTotalPaisa: Paisa;
  readonly pendingTotalPaisa: Paisa;
  readonly paidCount: number;
  readonly partialCount: number;
  readonly unpaidCount: number;
}

export interface MonthlyAccountingSummary {
  readonly monthKey: MonthKey;
  readonly todayLocalDate: LocalDate;
  readonly cashflow: MonthlyCashflowAndSavings;
  readonly netWorth: NetWorthSummary;
  readonly safeToSpend: SafeToSpendSummary;
  readonly limits: MonthlySpendingLimitSummary;
  readonly streaks: BudgetStreaksSummary;
  readonly runway: EmergencyRunwaySummary;
  readonly sinkingFunds: SinkingFundsSummary;
  readonly analytics: MonthlyAnalyticsSummary;
  readonly tuition: TuitionBoardSummary;
}

export interface FullAccountingState extends MonthlyAccountingSummary {
  readonly savingsLedger: readonly SavingsLedgerRow[];
  readonly trend6M: MultiMonthTrendSummary;
  readonly trend12M: MultiMonthTrendSummary;
}

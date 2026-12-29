import { computeMonthlySummary } from '../../../shared/accounting';
import { percentRatio } from '../../../shared/accounting/normalize';
import type {
  AccountingSnapshot,
  LendingOutflowBreakdown,
  MonthlyAccountingSummary,
} from '../../../shared/accounting/types';
import type { LocalDate, MonthKey } from '../../../shared/calendar';
import { addPaisa, subPaisa, type Paisa } from '../../../shared/money';

export interface HomeWalletPill {
  readonly walletId: string;
  readonly name: string;
  readonly icon: string;
  readonly color: string;
  readonly isDefault: boolean;
  readonly isArchived: boolean;
  readonly balancePaisa: Paisa;
}

export interface HeroBreakdownViewModel {
  readonly monthKey: MonthKey;
  readonly openingRolloverPaisa: Paisa;
  readonly introducedOpeningBalancePaisa: Paisa;
  readonly onBudgetIncomePaisa: Paisa;
  readonly offBudgetIncomeFootnotePaisa: Paisa;
  readonly onBudgetExpensePaisa: Paisa;
  readonly netTransfersToOffBudgetPaisa: Paisa;
  readonly netLendingOutflowPaisa: Paisa;
  readonly lendingBreakdown: LendingOutflowBreakdown;
  readonly onBudgetBalanceAdjustmentsPaisa: Paisa;
  readonly closingOnBudgetBalancePaisa: Paisa;
  readonly unpaidReservedFixedBillsPaisa: Paisa;
  readonly reservedBillCount: number;
  readonly overduePriorMonthBillCount: number;
  readonly safeToSpendPaisa: Paisa;
  readonly formulaReconciliationDeltaPaisa: Paisa;
}

export interface HomeHeroViewModel {
  readonly onBudgetBalancePaisa: Paisa;
  readonly safeToSpendPaisa: Paisa;
  readonly isSafeToSpendNegative: boolean;
  readonly unpaidReservedFixedBillsPaisa: Paisa;
  readonly reservedBillCount: number;
  readonly overduePriorMonthBillCount: number;
  readonly offBudgetIncomePaisa: Paisa;
  readonly activeWalletCount: number;
}

export interface HomePulseSavingsViewModel {
  readonly savedThisMonthPaisa: Paisa;
  readonly withdrawnThisMonthPaisa: Paisa;
  readonly netSavingsPaisa: Paisa;
  readonly totalIncomePaisa: Paisa;
  readonly savingsRatePercent: number;
  readonly savingsTargetPaisa: Paisa | null;
  readonly savingsUsagePercent: number | null;
  readonly metSavingsTargetStreak: number;
  readonly liquidSavingsBalancePaisa: Paisa;
  readonly investmentsBalancePaisa: Paisa;
  readonly totalWealthSavingsPaisa: Paisa;
}

export interface HomeDashboardViewModel {
  readonly summary: MonthlyAccountingSummary;
  readonly hero: HomeHeroViewModel;
  readonly breakdown: HeroBreakdownViewModel;
  readonly walletPills: readonly HomeWalletPill[];
  readonly pulseSavings: HomePulseSavingsViewModel;
}

/**
 * Computes the complete Home Screen Dashboard view model strictly from Phase 3's
 * pure `computeMonthlySummary` engine. Zero inline UI accounting math.
 */
export function buildHomeDashboardViewModel(
  snapshot: AccountingSnapshot,
  monthKey: MonthKey,
  todayLocalDate: LocalDate,
): HomeDashboardViewModel {
  const summary = computeMonthlySummary(snapshot, monthKey, { todayLocalDate });
  const { cashflow, netWorth, safeToSpend, limits, streaks } = summary;

  const walletMetaById = new Map(snapshot.wallets.map((w) => [w.id, w]));

  // Derive pills strictly from selected monthKey's month-end balances (historical parity).
  // Include archived On-Budget wallets only when balance !== 0 so pills sum to Hero total.
  const walletPills: HomeWalletPill[] = netWorth.walletBalances
    .filter((wb) => wb.isOnBudget && (!wb.isArchived || wb.balancePaisa !== 0))
    .map((wb) => {
      const meta = walletMetaById.get(wb.walletId);
      return {
        walletId: wb.walletId,
        name: wb.name,
        icon: meta?.icon ?? 'wallet',
        color: meta?.color ?? '#047857',
        isDefault: meta?.isDefault ?? false,
        isArchived: wb.isArchived,
        balancePaisa: wb.balancePaisa,
      };
    })
    .sort((a, b) => {
      if (a.isArchived !== b.isArchived) {
        return a.isArchived ? 1 : -1;
      }
      const orderA = walletMetaById.get(a.walletId)?.sortOrder ?? 0;
      const orderB = walletMetaById.get(b.walletId)?.sortOrder ?? 0;
      return orderA - orderB || a.name.localeCompare(b.name);
    });

  const activeWalletCount = snapshot.wallets.filter(
    (w) => w.deletedAt === null && !w.isArchived,
  ).length;

  // Formula 1 reconciliation check:
  // OpeningRollover + IntroducedOpening + OnBudgetIncome - OnBudgetExpense
  // - NetTransfersToOffBudget - NetLendingOutflow + OnBudgetBalanceAdjustments
  const expectedClosing = addPaisa(
    subPaisa(
      subPaisa(
        subPaisa(
          addPaisa(
            addPaisa(cashflow.openingRolloverPaisa, cashflow.introducedOpeningBalancePaisa),
            cashflow.onBudgetIncomePaisa,
          ),
          cashflow.onBudgetExpensePaisa,
        ),
        cashflow.netTransfersToOffBudgetPaisa,
      ),
      cashflow.netLendingOutflowPaisa,
    ),
    cashflow.onBudgetBalanceAdjustmentsPaisa,
  );
  const formulaReconciliationDeltaPaisa = subPaisa(
    cashflow.closingOnBudgetBalancePaisa,
    expectedClosing,
  );

  const savingsTargetPaisa = limits.savingsTargetPaisa;
  const savingsUsagePercent =
    savingsTargetPaisa !== null && savingsTargetPaisa > 0
      ? percentRatio(BigInt(cashflow.savings.netSavingsPaisa), BigInt(savingsTargetPaisa))
      : null;

  return {
    summary,
    hero: {
      onBudgetBalancePaisa: cashflow.closingOnBudgetBalancePaisa,
      safeToSpendPaisa: safeToSpend.safeToSpendPaisa,
      isSafeToSpendNegative: safeToSpend.safeToSpendPaisa < 0,
      unpaidReservedFixedBillsPaisa: safeToSpend.unpaidReservedFixedBillsPaisa,
      reservedBillCount: safeToSpend.reservedBills.length,
      overduePriorMonthBillCount: safeToSpend.overduePriorMonthBills.length,
      offBudgetIncomePaisa: cashflow.offBudgetIncomePaisa,
      activeWalletCount,
    },
    breakdown: {
      monthKey,
      openingRolloverPaisa: cashflow.openingRolloverPaisa,
      introducedOpeningBalancePaisa: cashflow.introducedOpeningBalancePaisa,
      onBudgetIncomePaisa: cashflow.onBudgetIncomePaisa,
      offBudgetIncomeFootnotePaisa: cashflow.offBudgetIncomePaisa,
      onBudgetExpensePaisa: cashflow.onBudgetExpensePaisa,
      netTransfersToOffBudgetPaisa: cashflow.netTransfersToOffBudgetPaisa,
      netLendingOutflowPaisa: cashflow.netLendingOutflowPaisa,
      lendingBreakdown: cashflow.lendingBreakdown,
      onBudgetBalanceAdjustmentsPaisa: cashflow.onBudgetBalanceAdjustmentsPaisa,
      closingOnBudgetBalancePaisa: cashflow.closingOnBudgetBalancePaisa,
      unpaidReservedFixedBillsPaisa: safeToSpend.unpaidReservedFixedBillsPaisa,
      reservedBillCount: safeToSpend.reservedBills.length,
      overduePriorMonthBillCount: safeToSpend.overduePriorMonthBills.length,
      safeToSpendPaisa: safeToSpend.safeToSpendPaisa,
      formulaReconciliationDeltaPaisa,
    },
    walletPills,
    pulseSavings: {
      savedThisMonthPaisa: cashflow.savings.savedThisMonthPaisa,
      withdrawnThisMonthPaisa: cashflow.savings.withdrawnThisMonthPaisa,
      netSavingsPaisa: cashflow.savings.netSavingsPaisa,
      totalIncomePaisa: cashflow.totalIncomePaisa,
      savingsRatePercent: cashflow.savings.savingsRatePercent,
      savingsTargetPaisa,
      savingsUsagePercent,
      metSavingsTargetStreak: streaks.metSavingsTargetStreak,
      liquidSavingsBalancePaisa: netWorth.liquidSavingsBalancePaisa,
      investmentsBalancePaisa: netWorth.investmentsBalancePaisa,
      totalWealthSavingsPaisa: netWorth.totalWealthSavingsPaisa,
    },
  };
}

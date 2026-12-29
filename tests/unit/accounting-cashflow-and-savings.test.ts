import { describe, expect, it } from 'vitest';
import {
  computeMonthlyCashflowAndSavings,
  computeSavingsLedger,
  computeWalletBalances,
} from '../../src/shared/accounting/ledger-and-balances.ts';
import {
  makeContact,
  makeDebtEntry,
  makeSnapshot,
  makeTx,
  makeWallet,
} from './accounting-fixtures.ts';

function sumOnBudgetWalletBalances(
  snapshot: Parameters<typeof computeWalletBalances>[0],
  monthKey: string,
): number {
  return computeWalletBalances(snapshot, { kind: 'month', monthKey })
    .filter((w) => w.isOnBudget)
    .reduce((acc, w) => acc + w.balancePaisa, 0);
}

describe('Seam 2: Formulas 1 & 5 (cashflow, savings, conservation, Journeys 1/3/5)', () => {
  it('matches PRD Journey 1 opening setup (no income, no monthly savings, exact wealth)', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-cash',
          name: 'মানিব্যাগ',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 30000, // ৳300
        }),
        makeWallet({
          id: 'w-bkash',
          name: 'bKash',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 20000, // ৳200
        }),
        makeWallet({
          id: 'w-sav',
          name: 'Savings Wallet',
          isOnBudget: false,
          containerType: 'savings',
          openingBalancePaisa: 4700000, // ৳47,000
        }),
      ],
    });

    const jan = computeMonthlyCashflowAndSavings(snapshot, '2026-01');
    expect(jan.openingRolloverPaisa).toBe(50000);
    expect(jan.onBudgetIncomePaisa).toBe(0);
    expect(jan.offBudgetIncomePaisa).toBe(0);
    expect(jan.totalIncomePaisa).toBe(0);
    expect(jan.onBudgetExpensePaisa).toBe(0);
    expect(jan.closingOnBudgetBalancePaisa).toBe(50000);
    expect(jan.savings.savedThisMonthPaisa).toBe(0);
    expect(jan.savings.withdrawnThisMonthPaisa).toBe(0);
    expect(jan.savings.netSavingsPaisa).toBe(0);
    expect(jan.savings.savingsRatePercent).toBe(0);
    expect(jan.conservation.actualTotalWealthSavingsPaisa).toBe(4700000);
    expect(jan.conservation.reconciliationDriftPaisa).toBe(0);
    expect(jan.closingOnBudgetBalancePaisa).toBe(sumOnBudgetWalletBalances(snapshot, '2026-01'));
  });

  it('matches PRD Journey 3 (৳5,000 tuition income -> ৳3,000 transfer to Savings -> ৳50,000 Total Wealth)', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-cash',
          name: 'মানিব্যাগ',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 30000,
        }),
        makeWallet({
          id: 'w-bkash',
          name: 'bKash',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 20000,
        }),
        makeWallet({
          id: 'w-sav',
          name: 'Savings Wallet',
          isOnBudget: false,
          containerType: 'savings',
          openingBalancePaisa: 4700000,
        }),
      ],
      transactions: [
        makeTx({
          id: 'tx-tuition',
          kind: 'income',
          date: '2026-01-05',
          totalAmountPaisa: 500000, // ৳5,000
          walletId: 'w-cash',
          subCategoryId: 'sub-tuition',
        }),
        makeTx({
          id: 'tx-save',
          kind: 'transfer',
          date: '2026-01-06',
          totalAmountPaisa: 300000, // ৳3,000
          walletId: 'w-cash',
          targetWalletId: 'w-sav',
        }),
      ],
    });

    const jan = computeMonthlyCashflowAndSavings(snapshot, '2026-01');
    expect(jan.onBudgetIncomePaisa).toBe(500000);
    expect(jan.totalIncomePaisa).toBe(500000);
    expect(jan.netTransfersToOffBudgetPaisa).toBe(300000);
    // 500 + 5000 - 3000 = 2500 -> 250000
    expect(jan.closingOnBudgetBalancePaisa).toBe(250000);
    expect(jan.savings.savedIntoLiquidSavingsPaisa).toBe(300000);
    expect(jan.savings.netSavingsPaisa).toBe(300000);
    // 3000 / 5000 = 60%
    expect(jan.savings.savingsRatePercent).toBe(60);
    expect(jan.conservation.actualTotalWealthSavingsPaisa).toBe(5000000);
    expect(jan.conservation.reconciliationDriftPaisa).toBe(0);
    expect(jan.closingOnBudgetBalancePaisa).toBe(sumOnBudgetWalletBalances(snapshot, '2026-01'));
  });

  it('matches PRD Journey 5 & L157 toggle OFF vs ON + per-entry override + Payable from Off-Budget Savings', () => {
    const baseData = {
      wallets: [
        makeWallet({
          id: 'w-cash',
          name: 'মানিব্যাগ',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 100000, // ৳1,000
        }),
        makeWallet({
          id: 'w-sav',
          name: 'Savings',
          isOnBudget: false,
          containerType: 'savings',
          openingBalancePaisa: 1000000, // ৳10,000
        }),
      ],
      contacts: [
        makeContact({ id: 'c-rahim', name: 'Rahim', direction: 'receivable' }),
        makeContact({ id: 'c-karim', name: 'Karim', direction: 'payable' }),
      ],
      debtEntries: [
        makeDebtEntry({
          id: 'd-old-rec',
          contactId: 'c-rahim',
          eventType: 'old_existing_due',
          amountPaisa: 500000,
          date: '2026-01-01',
        }),
        makeDebtEntry({
          id: 'd-rec-repay',
          contactId: 'c-rahim',
          eventType: 'repayment',
          amountPaisa: 300000, // ৳3,000 straight to Off-Budget Savings
          date: '2026-01-12',
          walletId: 'w-sav',
          linkedTransactionId: 'tx-rec-repay',
        }),
        makeDebtEntry({
          id: 'd-old-pay',
          contactId: 'c-karim',
          eventType: 'old_existing_due',
          amountPaisa: 200000,
          date: '2026-01-01',
        }),
        makeDebtEntry({
          id: 'd-pay-repay',
          contactId: 'c-karim',
          eventType: 'repayment',
          amountPaisa: 50000, // ৳500 repaid from Off-Budget Savings
          date: '2026-01-15',
          walletId: 'w-sav',
          linkedTransactionId: 'tx-pay-repay',
        }),
      ],
      transactions: [
        makeTx({
          id: 'tx-rec-repay',
          kind: 'debt_movement',
          date: '2026-01-12',
          totalAmountPaisa: 300000,
          walletId: 'w-sav',
          sourceDebtEntryId: 'd-rec-repay',
        }),
        makeTx({
          id: 'tx-pay-repay',
          kind: 'debt_movement',
          date: '2026-01-15',
          totalAmountPaisa: -50000,
          walletId: 'w-sav',
          sourceDebtEntryId: 'd-pay-repay',
        }),
      ],
    };

    // Toggle OFF (default)
    const snapOff = makeSnapshot({
      ...baseData,
      preferences: { includeDirectRepaymentsInMonthlySavings: false },
    });
    const resOff = computeMonthlyCashflowAndSavings(snapOff, '2026-01');
    expect(resOff.totalIncomePaisa).toBe(0);
    expect(resOff.netLendingOutflowPaisa).toBe(0);
    expect(resOff.closingOnBudgetBalancePaisa).toBe(100000);
    expect(resOff.savings.savedThisMonthPaisa).toBe(0);
    expect(resOff.savings.excludedDirectRepaymentsToOffBudgetPaisa).toBe(300000);
    expect(resOff.savings.payableRepaymentsFromLiquidSavingsPaisa).toBe(50000);
    expect(resOff.savings.withdrawnThisMonthPaisa).toBe(50000);
    expect(resOff.savings.netSavingsPaisa).toBe(-50000);
    // Total wealth: 10000 + 3000 - 500 = 12500 -> 1250000
    expect(resOff.conservation.actualTotalWealthSavingsPaisa).toBe(1250000);
    expect(resOff.conservation.reconciliationDriftPaisa).toBe(0);

    // Toggle ON
    const snapOn = makeSnapshot({
      ...baseData,
      preferences: { includeDirectRepaymentsInMonthlySavings: true },
    });
    const resOn = computeMonthlyCashflowAndSavings(snapOn, '2026-01');
    expect(resOn.totalIncomePaisa).toBe(0);
    expect(resOn.savings.includedDirectRepaymentsToLiquidSavingsPaisa).toBe(300000);
    expect(resOn.savings.excludedDirectRepaymentsToOffBudgetPaisa).toBe(0);
    expect(resOn.savings.savedThisMonthPaisa).toBe(300000);
    expect(resOn.savings.withdrawnThisMonthPaisa).toBe(50000);
    expect(resOn.savings.netSavingsPaisa).toBe(250000);
    expect(resOn.conservation.actualTotalWealthSavingsPaisa).toBe(1250000);
    expect(resOn.conservation.reconciliationDriftPaisa).toBe(0);

    // Per-entry override (true) overrides global toggle (false)
    const snapOverride = makeSnapshot({
      ...baseData,
      debtEntries: baseData.debtEntries.map((d) =>
        d.id === 'd-rec-repay' ? { ...d, countsTowardMonthlySavings: true } : d,
      ),
      preferences: { includeDirectRepaymentsInMonthlySavings: false },
    });
    const resOverride = computeMonthlyCashflowAndSavings(snapOverride, '2026-01');
    expect(resOverride.savings.savedThisMonthPaisa).toBe(300000);
    expect(resOverride.savings.excludedDirectRepaymentsToOffBudgetPaisa).toBe(0);
    expect(resOverride.conservation.reconciliationDriftPaisa).toBe(0);
  });

  it('keeps Savings <-> Investment invariant, Investment flows symmetric, and Off-Budget adjustments & fees exact', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-cash',
          name: 'Cash',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 1000000, // ৳10,000
        }),
        makeWallet({
          id: 'w-sav',
          name: 'Savings',
          isOnBudget: false,
          containerType: 'savings',
          openingBalancePaisa: 2000000, // ৳20,000
        }),
        makeWallet({
          id: 'w-inv',
          name: 'DPS',
          isOnBudget: false,
          containerType: 'investment',
          openingBalancePaisa: 500000, // ৳5,000
        }),
      ],
      transactions: [
        // On-Budget -> Investment (৳4,000)
        makeTx({
          id: 'tx-on-to-inv',
          kind: 'transfer',
          date: '2026-01-03',
          totalAmountPaisa: 400000,
          walletId: 'w-cash',
          targetWalletId: 'w-inv',
        }),
        // On-Budget transfer fee (৳20) -> counts in OnBudgetExpense_M
        makeTx({
          id: 'tx-fee-on',
          kind: 'expense',
          date: '2026-01-03',
          totalAmountPaisa: 2000,
          walletId: 'w-cash',
          linkedParentTransactionId: 'tx-on-to-inv',
          subCategoryId: 'sub-fees',
        }),
        // Investment -> On-Budget (matured DPS ৳1,500)
        makeTx({
          id: 'tx-inv-to-on',
          kind: 'transfer',
          date: '2026-01-10',
          totalAmountPaisa: 150000,
          walletId: 'w-inv',
          targetWalletId: 'w-cash',
        }),
        // Off-Budget transfer fee/charge (৳50) -> reduces WithdrawnThisMonth_M, NOT OnBudgetExpense_M
        makeTx({
          id: 'tx-fee-off',
          kind: 'expense',
          date: '2026-01-10',
          totalAmountPaisa: 5000,
          walletId: 'w-inv',
          linkedParentTransactionId: 'tx-inv-to-on',
          subCategoryId: 'sub-fees',
        }),
        // Savings <-> Investment (৳8,000) -> ZERO impact on NetSavings or TotalWealth
        makeTx({
          id: 'tx-sav-to-inv',
          kind: 'transfer',
          date: '2026-01-15',
          totalAmountPaisa: 800000,
          walletId: 'w-sav',
          targetWalletId: 'w-inv',
        }),
        // Off-Budget Balance Adjustment (+৳300 market gain on Investment)
        makeTx({
          id: 'tx-inv-adj',
          kind: 'balance_adjustment',
          date: '2026-01-25',
          totalAmountPaisa: 30000,
          walletId: 'w-inv',
        }),
        // On-Budget Balance Adjustment (-৳100 cash reconciliation)
        makeTx({
          id: 'tx-cash-adj',
          kind: 'balance_adjustment',
          date: '2026-01-26',
          totalAmountPaisa: -10000,
          walletId: 'w-cash',
        }),
      ],
    });

    const jan = computeMonthlyCashflowAndSavings(snapshot, '2026-01');
    expect(jan.onBudgetIncomePaisa).toBe(0);
    expect(jan.totalIncomePaisa).toBe(0);
    // Only the ৳20 On-Budget fee counts in OnBudgetExpense_M (NOT the ৳50 Off-Budget charge, NOT adj)
    expect(jan.onBudgetExpensePaisa).toBe(2000);
    expect(jan.netTransfersToOffBudgetPaisa).toBe(250000); // 4000 - 1500
    expect(jan.onBudgetBalanceAdjustmentsPaisa).toBe(-10000);
    // On-Budget closing: 10000 - 4000 - 20 + 1500 - 100 = 7380 -> 738000
    expect(jan.closingOnBudgetBalancePaisa).toBe(738000);
    expect(jan.closingOnBudgetBalancePaisa).toBe(sumOnBudgetWalletBalances(snapshot, '2026-01'));

    expect(jan.savings.transfersToInvestmentsPaisa).toBe(400000);
    expect(jan.savings.transfersFromInvestmentsPaisa).toBe(150000);
    expect(jan.savings.offBudgetChargesFromInvestmentsPaisa).toBe(5000);
    expect(jan.savings.savedIntoInvestmentsPaisa).toBe(400000);
    expect(jan.savings.withdrawnFromInvestmentsPaisa).toBe(155000);
    expect(jan.savings.internalWealthTransfersPaisa).toBe(800000);
    expect(jan.savings.netSavingsPaisa).toBe(245000); // 4000 - 1550
    expect(jan.savings.offBudgetBalanceAdjustmentsPaisa).toBe(30000);

    // Liquid: 20000 - 8000 = 12000; Inv: 5000 + 4000 - 1500 - 50 + 8000 + 300 = 15750
    // TotalWealth: 12000 + 15750 = 27750 -> 2775000
    // Check identity: 25000 (open) + 2450 (netSav) + 300 (offAdj) = 27750
    expect(jan.conservation.actualTotalWealthSavingsPaisa).toBe(2775000);
    expect(jan.conservation.expectedTotalWealthSavingsPaisa).toBe(2775000);
    expect(jan.conservation.reconciliationDriftPaisa).toBe(0);
  });

  it('handles direct Off-Budget Income (dividend / tuition straight to Savings -> 100% SavingsRate, OnBudget untouched)', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-cash',
          name: 'Cash',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 50000,
        }),
        makeWallet({
          id: 'w-sav',
          name: 'Savings',
          isOnBudget: false,
          containerType: 'savings',
          openingBalancePaisa: 100000,
        }),
      ],
      transactions: [
        makeTx({
          id: 'tx-div',
          kind: 'income',
          date: '2026-01-18',
          totalAmountPaisa: 25000, // ৳250 bank profit straight to Savings
          walletId: 'w-sav',
          subCategoryId: 'sub-div',
        }),
      ],
    });

    const jan = computeMonthlyCashflowAndSavings(snapshot, '2026-01');
    expect(jan.onBudgetIncomePaisa).toBe(0);
    expect(jan.offBudgetIncomePaisa).toBe(25000);
    expect(jan.totalIncomePaisa).toBe(25000);
    expect(jan.closingOnBudgetBalancePaisa).toBe(50000);
    expect(jan.savings.offBudgetIncomeToLiquidSavingsPaisa).toBe(25000);
    expect(jan.savings.savedThisMonthPaisa).toBe(25000);
    expect(jan.savings.netSavingsPaisa).toBe(25000);
    expect(jan.savings.savingsRatePercent).toBe(100);
    expect(jan.conservation.actualTotalWealthSavingsPaisa).toBe(125000);
    expect(jan.conservation.reconciliationDriftPaisa).toBe(0);
  });

  it('reconciles Formula 1 closingOnBudgetBalancePaisa === sum(On-Budget wallets) across mixed debt_movement & backdated cascades', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-cash',
          name: 'Cash',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 100000, // ৳1,000
          openingEffectiveDate: '2026-01-01',
        }),
        makeWallet({
          id: 'w-bkash',
          name: 'bKash',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 50000, // ৳500
          openingEffectiveDate: '2026-02-01',
        }),
        makeWallet({
          id: 'w-sav',
          name: 'Savings',
          isOnBudget: false,
          containerType: 'savings',
          openingBalancePaisa: 200000,
          openingEffectiveDate: '2026-01-01',
        }),
      ],
      contacts: [
        makeContact({ id: 'c-rec', name: 'Friend', direction: 'receivable' }),
        makeContact({ id: 'c-pay', name: 'Lender', direction: 'payable' }),
      ],
      debtEntries: [
        makeDebtEntry({
          id: 'd-lend',
          contactId: 'c-rec',
          eventType: 'new_with_wallet',
          amountPaisa: 30000, // lent ৳300 from cash
          date: '2026-01-10',
          walletId: 'w-cash',
          linkedTransactionId: 'tx-d-lend',
        }),
        makeDebtEntry({
          id: 'd-repay-in',
          contactId: 'c-rec',
          eventType: 'repayment',
          amountPaisa: 10000, // repaid ৳100 to bKash
          date: '2026-02-05',
          walletId: 'w-bkash',
          linkedTransactionId: 'tx-d-repay-in',
        }),
        makeDebtEntry({
          id: 'd-borrow',
          contactId: 'c-pay',
          eventType: 'new_with_wallet',
          amountPaisa: 40000, // borrowed ৳400 into cash
          date: '2026-02-08',
          walletId: 'w-cash',
          linkedTransactionId: 'tx-d-borrow',
        }),
        makeDebtEntry({
          id: 'd-repay-out',
          contactId: 'c-pay',
          eventType: 'repayment',
          amountPaisa: 15000, // repaid ৳150 from bKash
          date: '2026-02-12',
          walletId: 'w-bkash',
          linkedTransactionId: 'tx-d-repay-out',
        }),
      ],
      transactions: [
        makeTx({
          id: 'tx-inc',
          kind: 'income',
          date: '2026-01-05',
          totalAmountPaisa: 60000,
          walletId: 'w-cash',
        }),
        makeTx({
          id: 'tx-exp',
          kind: 'expense',
          date: '2026-01-06',
          totalAmountPaisa: 20000,
          walletId: 'w-cash',
        }),
        makeTx({
          id: 'tx-d-lend',
          kind: 'debt_movement',
          date: '2026-01-10',
          totalAmountPaisa: -30000,
          walletId: 'w-cash',
          sourceDebtEntryId: 'd-lend',
        }),
        makeTx({
          id: 'tx-d-repay-in',
          kind: 'debt_movement',
          date: '2026-02-05',
          totalAmountPaisa: 10000,
          walletId: 'w-bkash',
          sourceDebtEntryId: 'd-repay-in',
        }),
        makeTx({
          id: 'tx-d-borrow',
          kind: 'debt_movement',
          date: '2026-02-08',
          totalAmountPaisa: 40000,
          walletId: 'w-cash',
          sourceDebtEntryId: 'd-borrow',
        }),
        makeTx({
          id: 'tx-d-repay-out',
          kind: 'debt_movement',
          date: '2026-02-12',
          totalAmountPaisa: -15000,
          walletId: 'w-bkash',
          sourceDebtEntryId: 'd-repay-out',
        }),
        makeTx({
          id: 'tx-xfr-on',
          kind: 'transfer',
          date: '2026-02-14',
          totalAmountPaisa: 5000,
          walletId: 'w-cash',
          targetWalletId: 'w-bkash',
        }),
        makeTx({
          id: 'tx-adj',
          kind: 'balance_adjustment',
          date: '2026-02-18',
          totalAmountPaisa: 2500,
          walletId: 'w-bkash',
        }),
      ],
    });

    const jan = computeMonthlyCashflowAndSavings(snapshot, '2026-01');
    // Jan: 1000 + 600 - 200 - 300 (net lending) = 1100 -> 110000
    expect(jan.netLendingOutflowPaisa).toBe(30000);
    expect(jan.closingOnBudgetBalancePaisa).toBe(110000);
    expect(jan.closingOnBudgetBalancePaisa).toBe(sumOnBudgetWalletBalances(snapshot, '2026-01'));

    const feb = computeMonthlyCashflowAndSavings(snapshot, '2026-02');
    // Feb opening: 1100 rollover + 500 newly introduced bKash = 1600 -> 160000
    expect(feb.openingRolloverPaisa).toBe(110000);
    expect(feb.introducedOpeningBalancePaisa).toBe(50000);
    // Feb net lending: -100 (repay in) - 400 (borrow in) + 150 (repay out) = -350 -> -35000
    expect(feb.netLendingOutflowPaisa).toBe(-35000);
    expect(feb.lendingBreakdown.receivableRepaymentsReceivedPaisa).toBe(10000);
    expect(feb.lendingBreakdown.payableBorrowingsReceivedPaisa).toBe(40000);
    expect(feb.lendingBreakdown.payableRepaymentsPaidPaisa).toBe(15000);
    // Feb closing: 1100 + 500 - (-350) + 25 = 1975 -> 197500
    expect(feb.closingOnBudgetBalancePaisa).toBe(197500);
    expect(feb.closingOnBudgetBalancePaisa).toBe(sumOnBudgetWalletBalances(snapshot, '2026-02'));

    // Backdated ৳150 expense added in January cascades into February rollover & closing
    const withBackdated = makeSnapshot({
      ...snapshot,
      transactions: [
        ...snapshot.transactions,
        makeTx({
          id: 'tx-backdated',
          kind: 'expense',
          date: '2026-01-28',
          totalAmountPaisa: 15000,
          walletId: 'w-cash',
        }),
      ],
    });
    const febAfter = computeMonthlyCashflowAndSavings(withBackdated, '2026-02');
    expect(febAfter.openingRolloverPaisa).toBe(95000);
    expect(febAfter.closingOnBudgetBalancePaisa).toBe(182500);
    expect(febAfter.closingOnBudgetBalancePaisa).toBe(
      sumOnBudgetWalletBalances(withBackdated, '2026-02'),
    );

    // Savings Ledger covers M_0 through endMonthKey
    const ledger = computeSavingsLedger(snapshot, '2026-02');
    expect(ledger.map((r) => r.monthKey)).toEqual(['2026-01', '2026-02']);
    expect(ledger[1]?.endingTotalWealthSavingsPaisa).toBe(200000);
  });

  it('preserves zero conservation drift for Off-Budget spending transfers, soft-deleted transfer endpoints, and negative savingsRatePercent', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-cash',
          name: 'Cash',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 50000,
        }),
        makeWallet({
          id: 'w-off-spend',
          name: 'Off Spending',
          isOnBudget: false,
          containerType: 'spending',
          openingBalancePaisa: 20000,
        }),
        makeWallet({
          id: 'w-sav',
          name: 'Savings',
          isOnBudget: false,
          containerType: 'savings',
          openingBalancePaisa: 100000,
        }),
        makeWallet({
          id: 'w-del',
          name: 'Deleted',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 0,
          deletedAt: '2026-01-05T00:00:00.000Z',
        }),
      ],
      transactions: [
        // Income ৳1,000 into Cash
        makeTx({
          id: 'tx-inc',
          kind: 'income',
          date: '2026-01-03',
          totalAmountPaisa: 100000,
          walletId: 'w-cash',
        }),
        // Withdrawal Savings -> Cash (৳500) => netSavings -৳500, rate -50%
        makeTx({
          id: 'tx-wd',
          kind: 'transfer',
          date: '2026-01-06',
          totalAmountPaisa: 50000,
          walletId: 'w-sav',
          targetWalletId: 'w-cash',
        }),
        // Off-Budget ('spending') -> Savings (৳200) => counts as saving so conservation drift === 0
        makeTx({
          id: 'tx-off-sav',
          kind: 'transfer',
          date: '2026-01-07',
          totalAmountPaisa: 20000,
          walletId: 'w-off-spend',
          targetWalletId: 'w-sav',
        }),
        // Transfer referencing soft-deleted target wallet -> ignored identically in Formula 1 and wallet balances
        makeTx({
          id: 'tx-ghost-xfr',
          kind: 'transfer',
          date: '2026-01-08',
          totalAmountPaisa: 30000,
          walletId: 'w-cash',
          targetWalletId: 'w-del',
        }),
      ],
    });

    const jan = computeMonthlyCashflowAndSavings(snapshot, '2026-01');
    expect(jan.savings.savedThisMonthPaisa).toBe(20000);
    expect(jan.savings.withdrawnThisMonthPaisa).toBe(50000);
    expect(jan.savings.netSavingsPaisa).toBe(-30000);
    expect(jan.savings.savingsRatePercent).toBe(-30); // -300 / 1000
    expect(jan.conservation.actualTotalWealthSavingsPaisa).toBe(70000); // 1000 - 500 + 200
    expect(jan.conservation.reconciliationDriftPaisa).toBe(0);
    expect(jan.closingOnBudgetBalancePaisa).toBe(200000); // 500 + 1000 + 500
    expect(jan.closingOnBudgetBalancePaisa).toBe(sumOnBudgetWalletBalances(snapshot, '2026-01'));
  });
});

import { describe, expect, it } from 'vitest';
import { buildHomeDashboardViewModel } from '../../src/client/features/dashboard/dashboard-view-model.ts';
import {
  makeCategory,
  makeContact,
  makeDebtEntry,
  makeMonthlyGoal,
  makeOccurrence,
  makeRule,
  makeSnapshot,
  makeSplit,
  makeTx,
  makeWallet,
} from './accounting-fixtures.ts';

describe('buildHomeDashboardViewModel', () => {
  it('reconciles Hero Breakdown to exact paisa across mixed Income, Off-Budget Income footnote, Expense, Splits, Transfers, Fees, Lending, Adjustments & introduced wallets', () => {
    const cash = makeWallet({
      id: 'w-cash',
      name: 'মানিব্যাগ',
      isOnBudget: true,
      containerType: 'spending',
      isDefault: true,
      sortOrder: 0,
      openingBalancePaisa: 100000, // ৳1,000 in Nov
      openingEffectiveDate: '2026-11-01',
    });
    const bkash = makeWallet({
      id: 'w-bkash',
      name: 'বিকাশ',
      isOnBudget: true,
      containerType: 'spending',
      sortOrder: 1,
      openingBalancePaisa: 50000, // ৳500 introduced in Dec
      openingEffectiveDate: '2026-12-01',
    });
    const archivedZero = makeWallet({
      id: 'w-arch-zero',
      name: 'Old Zero Wallet',
      isOnBudget: true,
      isArchived: true,
      openingBalancePaisa: 0,
      openingEffectiveDate: '2026-11-01',
    });
    const archivedNonZero = makeWallet({
      id: 'w-arch-bal',
      name: 'Old Nagad',
      isOnBudget: true,
      isArchived: true,
      sortOrder: 2,
      openingBalancePaisa: 25000, // ৳250
      openingEffectiveDate: '2026-11-01',
    });
    const savings = makeWallet({
      id: 'w-sav',
      name: 'Savings Wallet',
      isOnBudget: false,
      containerType: 'savings',
      openingBalancePaisa: 4700000, // ৳47,000
      openingEffectiveDate: '2026-11-01',
    });
    const invest = makeWallet({
      id: 'w-inv',
      name: 'DPS',
      isOnBudget: false,
      containerType: 'investment',
      openingBalancePaisa: 1000000, // ৳10,000
      openingEffectiveDate: '2026-11-01',
    });

    const catExp = makeCategory({ id: 'p-exp', name: 'General', role: 'expense' });
    const subFood = makeCategory({
      id: 's-food',
      name: 'Food',
      parentId: 'p-exp',
      role: 'expense',
    });
    const subCare = makeCategory({
      id: 's-care',
      name: 'Personal Care',
      parentId: 'p-exp',
      role: 'expense',
    });
    const subFees = makeCategory({
      id: 's-fees',
      name: 'Fees/Charges',
      parentId: 'p-exp',
      role: 'expense',
    });
    const catInc = makeCategory({ id: 'p-inc', name: 'Income', role: 'income' });
    const subTuition = makeCategory({
      id: 's-tuition',
      name: 'Tuition',
      parentId: 'p-inc',
      role: 'income',
    });
    const subDiv = makeCategory({
      id: 's-div',
      name: 'Dividend',
      parentId: 'p-inc',
      role: 'income',
    });

    const rahim = makeContact({ id: 'c-rahim', name: 'Rahim', direction: 'receivable' });

    const snapshot = makeSnapshot({
      wallets: [cash, bkash, archivedZero, archivedNonZero, savings, invest],
      categories: [catExp, subFood, subCare, subFees, catInc, subTuition, subDiv],
      contacts: [rahim],
      transactions: [
        // Nov expense reducing Opening Rollover for Dec: cash 1000 - 200 = 800, archivedNonZero = 250 -> Rollover 1050
        makeTx({
          id: 'tx-nov-exp',
          kind: 'expense',
          date: '2026-11-10',
          totalAmountPaisa: 20000,
          walletId: 'w-cash',
          subCategoryId: 's-food',
        }),
        // Dec On-Budget Income: +৳5,000
        makeTx({
          id: 'tx-dec-inc',
          kind: 'income',
          date: '2026-12-02',
          totalAmountPaisa: 500000,
          walletId: 'w-cash',
          subCategoryId: 's-tuition',
        }),
        // Dec Off-Budget Income directly into Savings: +৳1,200 (footnote only on Hero!)
        makeTx({
          id: 'tx-dec-off-inc',
          kind: 'income',
          date: '2026-12-03',
          totalAmountPaisa: 120000,
          walletId: 'w-sav',
          subCategoryId: 's-div',
        }),
        // Dec Split Expense: ৳800 (500 Food + 300 Care) -> counted once!
        makeTx({
          id: 'tx-dec-split',
          kind: 'expense',
          date: '2026-12-04',
          totalAmountPaisa: 80000,
          walletId: 'w-cash',
          isSplit: true,
        }),
        // Dec Transfer On->On (cash -> bkash ৳1,000) + On-Budget fee (৳15 from bkash)
        makeTx({
          id: 'tx-dec-t-on',
          kind: 'transfer',
          date: '2026-12-05',
          totalAmountPaisa: 100000,
          walletId: 'w-cash',
          targetWalletId: 'w-bkash',
        }),
        makeTx({
          id: 'tx-dec-fee-on',
          kind: 'expense',
          date: '2026-12-05',
          totalAmountPaisa: 1500,
          walletId: 'w-bkash',
          linkedParentTransactionId: 'tx-dec-t-on',
          subCategoryId: 's-fees',
        }),
        // Dec Transfer On->Off Savings (৳3,000)
        makeTx({
          id: 'tx-dec-t-sav',
          kind: 'transfer',
          date: '2026-12-06',
          totalAmountPaisa: 300000,
          walletId: 'w-cash',
          targetWalletId: 'w-sav',
        }),
        // Dec Transfer Savings->Investment (৳500) + Off-Budget fee (৳25 from sav; excluded from On-Budget Expense!)
        makeTx({
          id: 'tx-dec-t-inv',
          kind: 'transfer',
          date: '2026-12-07',
          totalAmountPaisa: 50000,
          walletId: 'w-sav',
          targetWalletId: 'w-inv',
        }),
        makeTx({
          id: 'tx-dec-fee-off',
          kind: 'expense',
          date: '2026-12-07',
          totalAmountPaisa: 2500,
          walletId: 'w-sav',
          linkedParentTransactionId: 'tx-dec-t-inv',
          subCategoryId: 's-fees',
        }),
        // Dec Receivable loan from On-Budget Cash (৳400)
        makeTx({
          id: 'tx-dec-loan',
          kind: 'debt_movement',
          date: '2026-12-08',
          totalAmountPaisa: -40000,
          walletId: 'w-cash',
          sourceDebtEntryId: 'd-loan',
        }),
        // Dec On-Budget Balance Adjustment (-৳50)
        makeTx({
          id: 'tx-dec-adj',
          kind: 'balance_adjustment',
          date: '2026-12-09',
          totalAmountPaisa: -5000,
          walletId: 'w-bkash',
        }),
      ],
      transactionSplits: [
        makeSplit({
          id: 'sp-1',
          transactionId: 'tx-dec-split',
          subCategoryId: 's-food',
          amountPaisa: 50000,
        }),
        makeSplit({
          id: 'sp-2',
          transactionId: 'tx-dec-split',
          subCategoryId: 's-care',
          amountPaisa: 30000,
        }),
      ],
      debtEntries: [
        makeDebtEntry({
          id: 'd-loan',
          contactId: 'c-rahim',
          eventType: 'new_with_wallet',
          amountPaisa: 40000,
          date: '2026-12-08',
          walletId: 'w-cash',
          linkedTransactionId: 'tx-dec-loan',
        }),
      ],
      monthlyGoals: [
        makeMonthlyGoal({
          id: 'mg-dec',
          monthKey: '2026-12',
          baseSpendingLimitPaisa: 200000,
          savingsTargetPaisa: 400000,
        }),
      ],
    });

    const vm = buildHomeDashboardViewModel(snapshot, '2026-12', '2026-12-15');
    const b = vm.breakdown;

    expect(b.openingRolloverPaisa).toBe(105000); // 800 + 250
    expect(b.introducedOpeningBalancePaisa).toBe(50000); // bkash introduced Dec 1
    expect(b.onBudgetIncomePaisa).toBe(500000); // ৳5,000
    expect(b.offBudgetIncomeFootnotePaisa).toBe(120000); // ৳1,200 footnote
    expect(b.onBudgetExpensePaisa).toBe(81500); // 800 split + 15 On-Budget fee (excludes 25 Off-Budget fee)
    expect(b.netTransfersToOffBudgetPaisa).toBe(300000); // ৳3,000
    expect(b.netLendingOutflowPaisa).toBe(40000); // ৳400 loan
    expect(b.onBudgetBalanceAdjustmentsPaisa).toBe(-5000); // -৳50
    // Closing = 1050 + 500 + 5000 - 815 - 3000 - 400 - 50 = ৳2,285 (228500 paisa)
    expect(b.closingOnBudgetBalancePaisa).toBe(228500);
    expect(b.formulaReconciliationDeltaPaisa).toBe(0);

    // Pills: active cash + active bkash + non-zero archived Old Nagad (zero archived excluded, Off-Budget excluded)
    expect(vm.walletPills.map((p) => p.walletId)).toEqual(['w-cash', 'w-bkash', 'w-arch-bal']);
    const pillSum = vm.walletPills.reduce((sum, p) => sum + p.balancePaisa, 0);
    expect(pillSum).toBe(vm.hero.onBudgetBalancePaisa);
    expect(vm.walletPills.find((p) => p.walletId === 'w-arch-bal')?.isArchived).toBe(true);

    // Savings Rate denominator is TotalIncome_M (5000 + 1200 = 6200)
    expect(vm.pulseSavings.totalIncomePaisa).toBe(620000);
    expect(vm.pulseSavings.savedThisMonthPaisa).toBe(420000); // 3000 transfer + 1200 direct off-budget income
    expect(vm.pulseSavings.withdrawnThisMonthPaisa).toBe(2500); // 25 off-budget charge
    expect(vm.pulseSavings.netSavingsPaisa).toBe(417500);

    // Historical month parity: switching back to Nov 2026 shows Nov balances, NOT Dec balances
    const novVm = buildHomeDashboardViewModel(snapshot, '2026-11', '2026-12-15');
    expect(novVm.hero.onBudgetBalancePaisa).toBe(105000); // 800 + 250
    const novPillSum = novVm.walletPills.reduce((sum, p) => sum + p.balancePaisa, 0);
    expect(novPillSum).toBe(105000);
    expect(novVm.walletPills.find((p) => p.walletId === 'w-bkash')?.balancePaisa).toBe(0);
  });

  it('preserves negative Safe to Spend without clamping and excludes overdue prior-month bills', () => {
    const cash = makeWallet({
      id: 'w-cash',
      name: 'মানিব্যাগ',
      isOnBudget: true,
      openingBalancePaisa: 50000, // ৳500
      openingEffectiveDate: '2026-11-01',
    });
    const rentRule = makeRule({
      id: 'r-rent',
      title: 'Mess Rent',
      amountPaisa: 120000, // ৳1,200
      subCategoryId: 's-rent',
      defaultWalletId: 'w-cash',
      frequency: 'monthly',
      dueDay: 5,
      anchorDate: '2026-11-05',
      mode: 'reserve_manual',
    });
    const snapshot = makeSnapshot({
      wallets: [cash],
      categories: [
        makeCategory({ id: 'p-bills', name: 'Bills', role: 'expense' }),
        makeCategory({ id: 's-rent', name: 'Rent', parentId: 'p-bills', role: 'expense' }),
      ],
      recurringRules: [rentRule],
      recurringOccurrences: [
        makeOccurrence({
          id: 'occ-nov',
          ruleId: 'r-rent',
          cycleKey: '2026-11',
          scheduledDate: '2026-11-05',
          status: 'pending',
        }),
        makeOccurrence({
          id: 'occ-dec',
          ruleId: 'r-rent',
          cycleKey: '2026-12',
          scheduledDate: '2026-12-05',
          status: 'pending',
        }),
      ],
    });

    const vm = buildHomeDashboardViewModel(snapshot, '2026-12', '2026-12-10');
    expect(vm.hero.onBudgetBalancePaisa).toBe(50000);
    expect(vm.hero.unpaidReservedFixedBillsPaisa).toBe(120000); // Nov overdue excluded!
    expect(vm.hero.safeToSpendPaisa).toBe(-70000); // -৳700 signed negative
    expect(vm.hero.isSafeToSpendNegative).toBe(true);
    expect(vm.hero.overduePriorMonthBillCount).toBe(1);
    expect(vm.hero.reservedBillCount).toBe(1);
  });
});

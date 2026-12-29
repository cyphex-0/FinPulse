import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import {
  buildAnalyticsViewModel,
  buildCategoryDonutSeries,
  classifyGoalBarStatus,
  formatMomBadgeCopy,
  resolveDrillDownSelection,
  selectDrillDownRows,
  updateMicroLeakagePreferences,
} from '../../src/client/features/analytics/analytics-adapter';
import { buildHistorySearchIndex } from '../../src/client/features/history/history-filter';
import { createFinPulseDb } from '../../src/client/db';
import { createSyncOutbox } from '../../src/client/sync/outbox';
import {
  makeCategory,
  makeContact,
  makeDebtEntry,
  makeMonthlyGoal,
  makeReallocation,
  makeSnapshot,
  makeSplit,
  makeTx,
  makeWallet,
} from './accounting-fixtures';

function buildMixedMonthSnapshot() {
  const cash = makeWallet({
    id: 'w-cash',
    name: 'মানিব্যাগ',
    isOnBudget: true,
    containerType: 'spending',
    openingBalancePaisa: 1000000, // ৳10,000
    openingEffectiveDate: '2026-10-01',
  });
  const bkash = makeWallet({
    id: 'w-bkash',
    name: 'bKash',
    isOnBudget: true,
    containerType: 'spending',
    openingBalancePaisa: 200000, // ৳2,000
    openingEffectiveDate: '2026-10-01',
  });
  const savings = makeWallet({
    id: 'w-sav',
    name: 'Savings',
    isOnBudget: false,
    containerType: 'savings',
    openingBalancePaisa: 4700000, // ৳47,000
    openingEffectiveDate: '2026-10-01',
  });
  const invest = makeWallet({
    id: 'w-inv',
    name: 'DPS',
    isOnBudget: false,
    containerType: 'investment',
    openingBalancePaisa: 1000000, // ৳10,000
    openingEffectiveDate: '2026-10-01',
  });

  const pDaily = makeCategory({ id: 'p-daily', name: 'Daily', role: 'expense' });
  const sFood = makeCategory({
    id: 's-food',
    name: 'Food',
    parentId: 'p-daily',
    role: 'expense',
    monthlyCapPaisa: 50000, // ৳500
  });
  const sCare = makeCategory({
    id: 's-care',
    name: 'Personal Care',
    parentId: 'p-daily',
    role: 'expense',
  });
  const pFun = makeCategory({ id: 'p-fun', name: 'Fun', role: 'expense' });
  const sSnacks = makeCategory({
    id: 's-snacks',
    name: 'Snacks',
    parentId: 'p-fun',
    role: 'expense',
  });
  const pInc = makeCategory({ id: 'p-inc', name: 'Income', role: 'income' });
  const sSal = makeCategory({ id: 's-sal', name: 'Salary', parentId: 'p-inc', role: 'income' });

  const rahim = makeContact({ id: 'c-rahim', name: 'Rahim', direction: 'receivable' });
  const directRepay = makeDebtEntry({
    id: 'd-repay',
    contactId: 'c-rahim',
    eventType: 'repayment',
    amountPaisa: 300000, // ৳3,000
    date: '2026-12-08',
    walletId: 'w-sav',
    linkedTransactionId: 't-debt-repay',
    countsTowardMonthlySavings: null,
  });

  return makeSnapshot({
    wallets: [cash, bkash, savings, invest],
    categories: [pDaily, sFood, sCare, pFun, sSnacks, pInc, sSal],
    contacts: [rahim],
    debtEntries: [
      makeDebtEntry({
        id: 'd-init',
        contactId: 'c-rahim',
        eventType: 'old_existing_due',
        amountPaisa: 500000,
        date: '2026-10-01',
        walletId: null,
        linkedTransactionId: null,
      }),
      directRepay,
    ],
    transactions: [
      // On-Budget Income: ৳5,000
      makeTx({
        id: 't-inc-on',
        kind: 'income',
        date: '2026-12-01',
        totalAmountPaisa: 500000,
        walletId: 'w-cash',
        subCategoryId: 's-sal',
      }),
      // Direct Off-Budget Income into Savings: ৳1,000
      makeTx({
        id: 't-inc-off',
        kind: 'income',
        date: '2026-12-02',
        totalAmountPaisa: 100000,
        walletId: 'w-sav',
        subCategoryId: 's-sal',
      }),
      // Split receipt: ৳800 = ৳500 Food (Essential) + ৳300 Personal Care (Want)
      makeTx({
        id: 't-split',
        kind: 'expense',
        date: '2026-12-05',
        totalAmountPaisa: 80000,
        walletId: 'w-cash',
        subCategoryId: null,
        isSplit: true,
        note: 'Supermarket',
      }),
      // Small Want micro-leakage: ৳40
      makeTx({
        id: 't-micro-want',
        kind: 'expense',
        date: '2026-12-06',
        totalAmountPaisa: 4000,
        walletId: 'w-bkash',
        subCategoryId: 's-snacks',
        necessity: 'want',
        note: 'Tea',
      }),
      // Small Essential (excluded in want_only): ৳30
      makeTx({
        id: 't-micro-ess',
        kind: 'expense',
        date: '2026-12-06',
        totalAmountPaisa: 3000,
        walletId: 'w-cash',
        subCategoryId: 's-food',
        necessity: 'essential',
        note: 'Bread',
      }),
      // Transfer On-Budget -> Savings: ৳2,000 (COUNTS in NetSavings_M)
      makeTx({
        id: 't-to-sav',
        kind: 'transfer',
        date: '2026-12-07',
        totalAmountPaisa: 200000,
        walletId: 'w-cash',
        targetWalletId: 'w-sav',
      }),
      // Internal Savings -> Investment: ৳5,000 (MUST BE EXCLUDED from NetSavings_M!)
      makeTx({
        id: 't-internal',
        kind: 'transfer',
        date: '2026-12-07',
        totalAmountPaisa: 500000,
        walletId: 'w-sav',
        targetWalletId: 'w-inv',
      }),
      // Transfer Savings -> On-Budget withdrawal: ৳500 (COUNTS negatively in NetSavings_M)
      makeTx({
        id: 't-from-sav',
        kind: 'transfer',
        date: '2026-12-09',
        totalAmountPaisa: 50000,
        walletId: 'w-sav',
        targetWalletId: 'w-cash',
      }),
      // Balance adjustment & debt movement (MUST NOT pollute Income/Expense!)
      makeTx({
        id: 't-adj',
        kind: 'balance_adjustment',
        date: '2026-12-10',
        totalAmountPaisa: 25000,
        walletId: 'w-cash',
        subCategoryId: null,
      }),
      makeTx({
        id: 't-debt-repay',
        kind: 'debt_movement',
        date: '2026-12-08',
        totalAmountPaisa: 300000,
        walletId: 'w-sav',
        subCategoryId: null,
        sourceDebtEntryId: 'd-repay',
      }),
    ],
    transactionSplits: [
      makeSplit({
        id: 'sp-1',
        transactionId: 't-split',
        subCategoryId: 's-food',
        amountPaisa: 50000,
        necessity: 'essential',
      }),
      makeSplit({
        id: 'sp-2',
        transactionId: 't-split',
        subCategoryId: 's-care',
        amountPaisa: 30000,
        necessity: 'want',
      }),
    ],
  });
}

describe('Phase 10 analytics adapter & reconciliation', () => {
  it('reconciles KPI strip, charts, splits, Top 5, and Savings bar (excluding internal Savings↔Inv)', () => {
    const snapshot = buildMixedMonthSnapshot();
    const vm = buildAnalyticsViewModel(snapshot, '2026-12', '2026-12-15');

    // Exact KPI values
    expect(vm.kpis.onBudgetIncomePaisa).toBe(500000);
    expect(vm.kpis.offBudgetIncomePaisa).toBe(100000);
    expect(vm.kpis.totalIncomePaisa).toBe(600000);
    expect(vm.kpis.onBudgetExpensePaisa).toBe(87000); // 800 + 40 + 30 = 870
    // NetSavings = +2000 (to savings) + 1000 (off-budget inc) - 500 (withdrawal) = 2500
    // (Internal 5000 Sav->Inv AND direct debt repay 3000 w/ L157 OFF are excluded!)
    expect(vm.kpis.netSavingsPaisa).toBe(250000);

    // Zero reconciliation drift across every chart vs KPI strip
    expect(vm.reconciliation.hasAnyMismatch).toBe(false);
    expect(vm.reconciliation.categorySumDeltaPaisa).toBe(0);
    expect(vm.reconciliation.essentialWantDeltaPaisa).toBe(0);
    expect(vm.reconciliation.walletSpendingDeltaPaisa).toBe(0);
    expect(vm.reconciliation.dailyTrendDeltaPaisa).toBe(0);
    expect(vm.reconciliation.incomeDeltaPaisa).toBe(0);
    expect(vm.reconciliation.savingsBarSignedDeltaPaisa).toBe(0);
    expect(vm.reconciliation.savingsConservationDriftPaisa).toBe(0);

    // Savings bar txIds exclude internal Savings↔Inv & excluded direct repayment
    const savingsBar = vm.cashflowBars.find((b) => b.metric === 'savings');
    expect([...(savingsBar?.transactionIds ?? [])].sort()).toEqual([
      't-from-sav',
      't-inc-off',
      't-to-sav',
    ]);

    // Top 5 is strictly receipt-level (split receipt ৳800 counted once)
    expect(vm.top5Expenses[0]?.transactionId).toBe('t-split');
    expect(vm.top5Expenses[0]?.amountPaisa).toBe(80000);
    expect(vm.top5Expenses[0]?.isSplit).toBe(true);

    // Category Donut Parent -> Sub drill-down sums match parent total identically
    const parentSeries = buildCategoryDonutSeries(vm.categoryBreakdown, null);
    expect(parentSeries.level).toBe('parent');
    const dailyParent = parentSeries.slices.find((s) => s.id === 'p-daily');
    expect(dailyParent?.amountPaisa).toBe(83000); // 500 + 300 + 30

    const subSeries = buildCategoryDonutSeries(vm.categoryBreakdown, 'p-daily');
    expect(subSeries.level).toBe('sub');
    expect(subSeries.slices.reduce((sum, s) => sum + s.amountPaisa, 0)).toBe(83000);

    // Missing parent falls back cleanly to parent level
    const fallbackSeries = buildCategoryDonutSeries(vm.categoryBreakdown, 'non-existent');
    expect(fallbackSeries.level).toBe('parent');

    // Drill-down live resolution & split reconciliation metadata
    const txById = new Map(snapshot.transactions.map((t) => [t.id, t]));
    const index = buildHistorySearchIndex(snapshot);
    const foodResolved = resolveDrillDownSelection(
      { kind: 'category_sub', parentId: 'p-daily', subCategoryId: 's-food' },
      vm,
      txById,
    );
    expect(foodResolved?.sliceAmountPaisa).toBe(53000); // 500 split line + 30 bread
    expect(foodResolved?.containsSplits).toBe(true);

    const rows = selectDrillDownRows(foodResolved?.transactionIds ?? [], index);
    expect(rows.hasSplitReceipts).toBe(true);
    expect(rows.items.map((r) => r.transaction.id).sort()).toEqual(['t-micro-ess', 't-split']);
    expect(rows.receiptHeaderTotalPaisa).toBe(83000); // 800 header + 30 header

    // Deleting/missing drill-down target returns null (auto-close)
    expect(
      resolveDrillDownSelection({ kind: 'top_expense', transactionId: 'deleted-id' }, vm, txById),
    ).toBeNull();
  });

  it('includes direct Off-Budget receivable repayment in Savings bar when PRD L157 toggle is ON', () => {
    const base = buildMixedMonthSnapshot();
    const withL157On = {
      ...base,
      preferences: { includeDirectRepaymentsInMonthlySavings: true },
    };
    const vm = buildAnalyticsViewModel(withL157On, '2026-12', '2026-12-15');
    expect(vm.kpis.netSavingsPaisa).toBe(550000); // +2500 + 3000
    expect(vm.reconciliation.savingsBarSignedDeltaPaisa).toBe(0);
    const savingsBar = vm.cashflowBars.find((b) => b.metric === 'savings');
    expect([...(savingsBar?.transactionIds ?? [])].sort()).toEqual([
      't-debt-repay',
      't-from-sav',
      't-inc-off',
      't-to-sav',
    ]);
  });

  it('handles Micro-Leakage want_only vs all toggle, threshold updates, and persistence', async () => {
    const base = buildMixedMonthSnapshot();
    const vmDefault = buildAnalyticsViewModel(base, '2026-12', '2026-12-15');
    // Default want_only <= ৳50 -> only t-micro-want (৳40), excludes t-micro-ess (৳30)
    expect(vmDefault.microLeakage.mode).toBe('want_only');
    expect(vmDefault.microLeakage.thresholdPaisa).toBe(5000);
    expect(vmDefault.microLeakage.totalPaisa).toBe(4000);
    expect(vmDefault.microLeakageTxIds).toEqual(['t-micro-want']);

    const vmAll = buildAnalyticsViewModel(
      { ...base, preferences: { microLeakageMode: 'all', microLeakageThresholdPaisa: 5000 } },
      '2026-12',
      '2026-12-15',
    );
    expect(vmAll.microLeakage.totalPaisa).toBe(7000); // 40 + 30
    expect([...vmAll.microLeakageTxIds].sort()).toEqual(['t-micro-ess', 't-micro-want']);

    // Raising threshold to ৳300 pulls in the ৳300 Want split line from t-split!
    const vmHigher = buildAnalyticsViewModel(
      {
        ...base,
        preferences: { microLeakageMode: 'want_only', microLeakageThresholdPaisa: 30000 },
      },
      '2026-12',
      '2026-12-15',
    );
    expect(vmHigher.microLeakage.totalPaisa).toBe(34000);
    expect(vmHigher.microLeakage.lineCount).toBe(2);
    expect([...vmHigher.microLeakageTxIds].sort()).toEqual(['t-micro-want', 't-split']);

    // Persistence round-trip via upsertAppPreferences on isolated fake-indexeddb
    const db = createFinPulseDb(`finpulse-p10-${crypto.randomUUID()}`, {
      indexedDB: new IDBFactory(),
      IDBKeyRange,
    });
    const outbox = createSyncOutbox(db, { getDeviceId: () => Promise.resolve('dev-test') });
    try {
      const saved = await updateMicroLeakagePreferences(outbox, db, {
        microLeakageMode: 'all',
        microLeakageThresholdPaisa: 10000,
      });
      expect(saved.microLeakageMode).toBe('all');
      expect(saved.microLeakageThresholdPaisa).toBe(10000);
    } finally {
      await db.delete();
    }
  });

  it('classifies Neutralization bar statuses and Journey 4 Jan/Feb states accurately', () => {
    expect(classifyGoalBarStatus('on_track')).toMatchObject({
      tone: 'emerald',
      hasBalanceIcon: false,
    });
    expect(classifyGoalBarStatus('neutralized')).toMatchObject({
      tone: 'blue',
      hasBalanceIcon: true,
    });
    expect(classifyGoalBarStatus('partial')).toMatchObject({ tone: 'amber', hasBalanceIcon: true });
    expect(classifyGoalBarStatus('unadjusted')).toMatchObject({
      tone: 'rose',
      hasBalanceIcon: false,
    });
    expect(classifyGoalBarStatus('pending_review')).toMatchObject({
      tone: 'rose',
      hasBalanceIcon: false,
    });
    expect(classifyGoalBarStatus('over_budget')).toMatchObject({
      tone: 'rose',
      hasBalanceIcon: false,
    });
    expect(classifyGoalBarStatus('no_limit')).toMatchObject({
      tone: 'slate',
      hasBalanceIcon: false,
    });

    const cash = makeWallet({
      id: 'w-c',
      name: 'Cash',
      openingBalancePaisa: 200000,
      openingEffectiveDate: '2026-01-01',
    });
    const p = makeCategory({ id: 'p-e', name: 'General', role: 'expense' });
    const s = makeCategory({ id: 's-e', name: 'Food', parentId: 'p-e', role: 'expense' });
    const j4 = makeSnapshot({
      wallets: [cash],
      categories: [p, s],
      transactions: [
        makeTx({
          id: 'jan-exp',
          kind: 'expense',
          date: '2026-01-10',
          totalAmountPaisa: 60000,
          walletId: 'w-c',
          subCategoryId: 's-e',
        }),
        makeTx({
          id: 'feb-exp',
          kind: 'expense',
          date: '2026-02-10',
          totalAmountPaisa: 35000,
          walletId: 'w-c',
          subCategoryId: 's-e',
        }),
      ],
      monthlyGoals: [
        makeMonthlyGoal({ id: 'mg-jan', monthKey: '2026-01', baseSpendingLimitPaisa: 50000 }),
        makeMonthlyGoal({
          id: 'mg-feb',
          monthKey: '2026-02',
          baseSpendingLimitPaisa: 50000,
          neutralizationMode: 'full',
        }),
      ],
    });
    const vm = buildAnalyticsViewModel(j4, '2026-02', '2026-02-20');
    const janPoint = vm.trend6M.find((pt) => pt.monthKey === '2026-01');
    const febPoint = vm.trend6M.find((pt) => pt.monthKey === '2026-02');
    expect(janPoint?.goalBarStatus).toBe('neutralized');
    expect(febPoint?.goalBarStatus).toBe('on_track');
  });

  it('honors single-month reallocations in 2+ consecutive months sub-category overspend callout', () => {
    const cash = makeWallet({
      id: 'w-c',
      name: 'Cash',
      openingBalancePaisa: 500000,
      openingEffectiveDate: '2026-10-01',
    });
    const p = makeCategory({ id: 'p-e', name: 'General', role: 'expense' });
    const sFood = makeCategory({
      id: 's-food',
      name: 'Food',
      parentId: 'p-e',
      role: 'expense',
      monthlyCapPaisa: 50000,
    });
    const sOther = makeCategory({
      id: 's-other',
      name: 'Other',
      parentId: 'p-e',
      role: 'expense',
      monthlyCapPaisa: 50000,
    });

    const base = makeSnapshot({
      wallets: [cash],
      categories: [p, sFood, sOther],
      transactions: [
        makeTx({
          id: 't-oct',
          kind: 'expense',
          date: '2026-10-10',
          totalAmountPaisa: 60000,
          walletId: 'w-c',
          subCategoryId: 's-food',
        }),
        makeTx({
          id: 't-nov',
          kind: 'expense',
          date: '2026-11-10',
          totalAmountPaisa: 60000,
          walletId: 'w-c',
          subCategoryId: 's-food',
        }),
        makeTx({
          id: 't-dec',
          kind: 'expense',
          date: '2026-12-10',
          totalAmountPaisa: 60000,
          walletId: 'w-c',
          subCategoryId: 's-food',
        }),
      ],
    });
    const vmNoRealloc = buildAnalyticsViewModel(base, '2026-12', '2026-12-20');
    expect(vmNoRealloc.consecutiveOverspendCallouts[0]?.consecutiveMonths).toBe(3);

    // Reallocating +৳150 into Food strictly in Nov breaks the consecutive streak at Dec (only 1 month)
    const vmWithNovRealloc = buildAnalyticsViewModel(
      {
        ...base,
        categoryReallocations: [
          makeReallocation({
            id: 'r-nov',
            monthKey: '2026-11',
            fromSubCategoryId: 's-other',
            toSubCategoryId: 's-food',
            amountPaisa: 15000,
          }),
        ],
      },
      '2026-12',
      '2026-12-20',
    );
    expect(vmWithNovRealloc.consecutiveOverspendCallouts).toEqual([]);
  });

  it('omits MoM badge when prior month is ৳0 and handles down/up/flat', () => {
    expect(
      formatMomBadgeCopy({
        currentMonthKey: '2026-12',
        previousMonthKey: '2026-11',
        currentExpensePaisa: 50000,
        previousExpensePaisa: 0,
        deltaPaisa: 50000,
        deltaPercent: null,
        direction: 'up',
      }),
    ).toBeNull();

    expect(
      formatMomBadgeCopy({
        currentMonthKey: '2026-12',
        previousMonthKey: '2026-11',
        currentExpensePaisa: 88000,
        previousExpensePaisa: 100000,
        deltaPaisa: -12000,
        deltaPercent: -12,
        direction: 'down',
      }),
    ).toEqual({
      text: 'Spending 12% lower than last month',
      tone: 'emerald',
      direction: 'down',
    });

    expect(
      formatMomBadgeCopy({
        currentMonthKey: '2026-12',
        previousMonthKey: '2026-11',
        currentExpensePaisa: 100000,
        previousExpensePaisa: 100000,
        deltaPaisa: 0,
        deltaPercent: 0,
        direction: 'flat',
      }),
    ).toEqual({
      text: 'Same spending as last month',
      tone: 'neutral',
      direction: 'flat',
    });
  });

  it('produces accurate 6M and 1Y curves with pre-M0 zero flows and Liquid vs Total Wealth separation', () => {
    const emptyVm = buildAnalyticsViewModel(makeSnapshot(), '2026-12', '2026-12-15');
    expect(emptyVm.isMonthEmpty).toBe(true);
    expect(emptyVm.hasAnyHistoricalData).toBe(false);
    expect(emptyVm.trend6M).toHaveLength(6);
    expect(emptyVm.trend12M).toHaveLength(12);

    const vm = buildAnalyticsViewModel(buildMixedMonthSnapshot(), '2026-12', '2026-12-15');
    expect(vm.trend6M).toHaveLength(6);
    expect(vm.trend12M).toHaveLength(12);
    // Months strictly earlier than M_0 (2026-10) stay cleanly zeroed
    const sep = vm.trend12M.find((p) => p.monthKey === '2026-09');
    expect(sep?.cumulativeLiquidSavingsPaisa).toBe(0);
    expect(sep?.cumulativeTotalWealthSavingsPaisa).toBe(0);
    // Dec: Liquid = 47000 + 1000 (off-inc) + 2000 (transfer) - 5000 (to inv) - 500 (withdraw) + 3000 (repay) = 47500
    // Investments = 10000 + 5000 = 15000; Total Wealth = 62500
    const dec = vm.trend12M.find((p) => p.monthKey === '2026-12');
    expect(dec?.cumulativeLiquidSavingsPaisa).toBe(4750000);
    expect(dec?.cumulativeInvestmentsPaisa).toBe(1500000);
    expect(dec?.cumulativeTotalWealthSavingsPaisa).toBe(6250000);
  });
});

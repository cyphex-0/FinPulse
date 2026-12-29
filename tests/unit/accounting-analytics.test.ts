import { describe, expect, it } from 'vitest';
import {
  computeCategoryCaps,
  computeMonthlyAnalytics,
  computeMultiMonthTrend,
} from '../../src/shared/accounting/analytics-and-tuition.ts';
import {
  makeCategory,
  makeMonthlyGoal,
  makeReallocation,
  makeSnapshot,
  makeSplit,
  makeTx,
  makeWallet,
} from './accounting-fixtures.ts';

describe('Seam 6: category caps, reallocations, analytics & multi-month trends', () => {
  it('keeps uncapped sub-categories null/not-overspent and reverts single-month reallocations in M+1', () => {
    const snapshot = makeSnapshot({
      wallets: [makeWallet({ id: 'w-cash', name: 'Cash', openingBalancePaisa: 500000 })],
      categories: [
        makeCategory({ id: 'cat-gen', name: 'General', role: 'expense' }),
        makeCategory({
          id: 'sub-food',
          name: 'Food',
          parentId: 'cat-gen',
          monthlyCapPaisa: 100000, // ৳1,000
        }),
        makeCategory({
          id: 'sub-trans',
          name: 'Transport',
          parentId: 'cat-gen',
          monthlyCapPaisa: 50000, // ৳500
        }),
        makeCategory({
          id: 'sub-misc',
          name: 'Misc',
          parentId: 'cat-gen',
          monthlyCapPaisa: null, // UNCAPPED
        }),
      ],
      categoryReallocations: [
        // Shift ৳200 cap from Food -> Transport ONLY in January
        makeReallocation({
          id: 'ra-1',
          monthKey: '2026-01',
          fromSubCategoryId: 'sub-food',
          toSubCategoryId: 'sub-trans',
          amountPaisa: 20000,
        }),
        // Soft-deleted reallocation ignored
        makeReallocation({
          id: 'ra-del',
          monthKey: '2026-01',
          fromSubCategoryId: 'sub-food',
          toSubCategoryId: 'sub-misc',
          amountPaisa: 10000,
          deletedAt: '2026-01-02T00:00:00.000Z',
        }),
      ],
      transactions: [
        // Jan: Food ৳850 (> ৳800 adjusted cap -> overspent!), Transport ৳650 (<= ৳700 adjusted cap -> OK!), Misc ৳900 (uncapped -> NOT overspent!)
        makeTx({
          id: 't1',
          kind: 'expense',
          date: '2026-01-10',
          totalAmountPaisa: 85000,
          walletId: 'w-cash',
          subCategoryId: 'sub-food',
        }),
        makeTx({
          id: 't2',
          kind: 'expense',
          date: '2026-01-11',
          totalAmountPaisa: 65000,
          walletId: 'w-cash',
          subCategoryId: 'sub-trans',
        }),
        makeTx({
          id: 't3',
          kind: 'expense',
          date: '2026-01-12',
          totalAmountPaisa: 90000,
          walletId: 'w-cash',
          subCategoryId: 'sub-misc',
        }),
        // Feb: Food ৳850 (<= ৳1,000 reverted base cap -> OK!), Transport ৳650 (> ৳500 reverted base cap -> overspent!)
        makeTx({
          id: 't4',
          kind: 'expense',
          date: '2026-02-10',
          totalAmountPaisa: 85000,
          walletId: 'w-cash',
          subCategoryId: 'sub-food',
        }),
        makeTx({
          id: 't5',
          kind: 'expense',
          date: '2026-02-11',
          totalAmountPaisa: 65000,
          walletId: 'w-cash',
          subCategoryId: 'sub-trans',
        }),
      ],
    });

    const janCaps = computeCategoryCaps(snapshot, '2026-01');
    const janFood = janCaps.find((c) => c.subCategoryId === 'sub-food');
    const janTrans = janCaps.find((c) => c.subCategoryId === 'sub-trans');
    const janMisc = janCaps.find((c) => c.subCategoryId === 'sub-misc');

    expect(janFood?.effectiveCapPaisa).toBe(80000);
    expect(janFood?.isOverspent).toBe(true);
    expect(janTrans?.effectiveCapPaisa).toBe(70000);
    expect(janTrans?.isOverspent).toBe(false);
    // Explicit Uncapped Sub-Category Guard
    expect(janMisc?.effectiveCapPaisa).toBeNull();
    expect(janMisc?.isOverspent).toBe(false);

    // Reverts automatically in February
    const febCaps = computeCategoryCaps(snapshot, '2026-02');
    expect(febCaps.find((c) => c.subCategoryId === 'sub-food')?.effectiveCapPaisa).toBe(100000);
    expect(febCaps.find((c) => c.subCategoryId === 'sub-food')?.isOverspent).toBe(false);
    expect(febCaps.find((c) => c.subCategoryId === 'sub-trans')?.effectiveCapPaisa).toBe(50000);
    expect(febCaps.find((c) => c.subCategoryId === 'sub-trans')?.isOverspent).toBe(true);
  });

  it('aggregates split receipt once at receipt level and splits line items (incl. Micro-Leakage want_only vs all, spikes, MoM & 2+ month callout)', () => {
    const baseSnapshot = {
      wallets: [
        makeWallet({ id: 'w-cash', name: 'মানিব্যাগ', openingBalancePaisa: 500000 }),
        makeWallet({ id: 'w-bkash', name: 'bKash', openingBalancePaisa: 500000 }),
      ],
      categories: [
        makeCategory({ id: 'cat-gen', name: 'General', role: 'expense' }),
        makeCategory({
          id: 'sub-food',
          name: 'Food',
          parentId: 'cat-gen',
          monthlyCapPaisa: 40000, // ৳400 cap (overspent Jan & Feb!)
        }),
        makeCategory({
          id: 'sub-care',
          name: 'Personal Care',
          parentId: 'cat-gen',
          monthlyCapPaisa: null,
        }),
        makeCategory({
          id: 'sub-snack',
          name: 'Snacks',
          parentId: 'cat-gen',
          monthlyCapPaisa: null,
        }),
      ],
      monthlyGoals: [
        // Feb limit ৳3,100 in 28-day Feb -> daily limit line = round(310000/28) = 11071
        // 1.5 * 11071 = 16606.5 -> day with ৳800 (80000) is a SPIKE; day with ৳100 (10000) is NOT.
        makeMonthlyGoal({ id: 'g-feb', monthKey: '2026-02', baseSpendingLimitPaisa: 310000 }),
      ],
      transactions: [
        // Jan prior-month baseline: ৳1,000 Food (overspent > ৳400 cap!)
        makeTx({
          id: 'tx-jan-food',
          kind: 'expense',
          date: '2026-01-10',
          totalAmountPaisa: 100000,
          walletId: 'w-cash',
          subCategoryId: 'sub-food',
        }),
        // Feb split receipt: ৳800 total (৳500 Food Essential + ৳300 Personal Care Want)
        makeTx({
          id: 'tx-split',
          kind: 'expense',
          date: '2026-02-05',
          totalAmountPaisa: 80000,
          walletId: 'w-cash',
          isSplit: true,
        }),
        // Feb small Want snack: ৳40 (4000 <= 5000)
        makeTx({
          id: 'tx-snack-want',
          kind: 'expense',
          date: '2026-02-06',
          totalAmountPaisa: 4000,
          walletId: 'w-bkash',
          subCategoryId: 'sub-snack',
          necessity: 'want',
        }),
        // Feb small Essential food: ৳50 (5000 <= 5000)
        makeTx({
          id: 'tx-food-ess',
          kind: 'expense',
          date: '2026-02-06',
          totalAmountPaisa: 5000,
          walletId: 'w-cash',
          subCategoryId: 'sub-food',
          necessity: 'essential',
        }),
        // Feb borderline snack: ৳50.01 (5001 > 5000) -> excluded from micro-leakage
        makeTx({
          id: 'tx-snack-over',
          kind: 'expense',
          date: '2026-02-06',
          totalAmountPaisa: 5001,
          walletId: 'w-bkash',
          subCategoryId: 'sub-snack',
          necessity: 'want',
        }),
        // Transfer & Balance Adjustment excluded from all spending analytics
        makeTx({
          id: 'tx-xfr',
          kind: 'transfer',
          date: '2026-02-07',
          totalAmountPaisa: 10000,
          walletId: 'w-cash',
          targetWalletId: 'w-bkash',
        }),
        makeTx({
          id: 'tx-adj',
          kind: 'balance_adjustment',
          date: '2026-02-07',
          totalAmountPaisa: -20000,
          walletId: 'w-cash',
        }),
      ],
      transactionSplits: [
        makeSplit({
          id: 'sp-food',
          transactionId: 'tx-split',
          subCategoryId: 'sub-food',
          amountPaisa: 50000,
          necessity: 'essential',
        }),
        makeSplit({
          id: 'sp-care',
          transactionId: 'tx-split',
          subCategoryId: 'sub-care',
          amountPaisa: 30000,
          necessity: 'want',
        }),
      ],
    };

    const wantOnly = computeMonthlyAnalytics(
      makeSnapshot({
        ...baseSnapshot,
        preferences: { microLeakageMode: 'want_only', microLeakageThresholdPaisa: 5000 },
      }),
      '2026-02',
      { todayLocalDate: '2026-02-15' },
    );

    // Total Feb On-Budget expense: 800 + 40 + 50 + 50.01 = 940.01 -> 94001 paisa across 4 receipts!
    expect(wantOnly.totalOnBudgetExpensePaisa).toBe(94001);
    expect(wantOnly.receiptCount).toBe(4);
    expect(wantOnly.top5Expenses[0]?.transactionId).toBe('tx-split');
    expect(wantOnly.top5Expenses[0]?.amountPaisa).toBe(80000);

    // Category drill-down (line-item level)
    const genNode = wantOnly.categoryBreakdown.find((p) => p.categoryId === 'cat-gen');
    expect(genNode?.amountPaisa).toBe(94001);
    expect(genNode?.children.find((s) => s.subCategoryId === 'sub-food')?.amountPaisa).toBe(55000);
    expect(genNode?.children.find((s) => s.subCategoryId === 'sub-care')?.amountPaisa).toBe(30000);
    expect(genNode?.children.find((s) => s.subCategoryId === 'sub-snack')?.amountPaisa).toBe(9001);

    // Essential vs Want (line-item level): Essential = 500 + 50 = 550; Want = 300 + 40 + 50.01 = 390.01
    expect(wantOnly.essentialVsWant.essentialPaisa).toBe(55000);
    expect(wantOnly.essentialVsWant.wantPaisa).toBe(39001);

    // Micro-Leakage want_only: only tx-snack-want (৳40)
    expect(wantOnly.microLeakage.totalPaisa).toBe(4000);
    expect(wantOnly.microLeakage.lineCount).toBe(1);
    expect(wantOnly.microLeakage.receiptCount).toBe(1);

    // Micro-Leakage 'all': tx-snack-want (৳40) + tx-food-ess (৳50) = ৳90
    const allMode = computeMonthlyAnalytics(
      makeSnapshot({
        ...baseSnapshot,
        preferences: { microLeakageMode: 'all', microLeakageThresholdPaisa: 5000 },
      }),
      '2026-02',
      { todayLocalDate: '2026-02-15' },
    );
    expect(allMode.microLeakage.totalPaisa).toBe(9000);
    expect(allMode.microLeakage.lineCount).toBe(2);

    // Daily trend: 28 days in Feb 2026; day 5 (80000) is spike (> 1.5 * 11071); day 6 (14001) is NOT spike
    expect(wantOnly.dailyTrend).toHaveLength(28);
    expect(wantOnly.dailyLimitLinePaisa).toBe(11071);
    expect(wantOnly.dailyTrend[4]?.amountPaisa).toBe(80000);
    expect(wantOnly.dailyTrend[4]?.isSpike).toBe(true);
    expect(wantOnly.dailyTrend[5]?.amountPaisa).toBe(14001);
    expect(wantOnly.dailyTrend[5]?.isSpike).toBe(false);

    // Wallet-wise: Cash = 800 + 50 = 850; bKash = 40 + 50.01 = 90.01
    expect(wantOnly.walletSpending.map((w) => [w.walletId, w.amountPaisa])).toEqual([
      ['w-cash', 85000],
      ['w-bkash', 9001],
    ]);

    // MoM delta: Feb 94001 vs Jan 100000 -> -5999 (-6%)
    expect(wantOnly.momComparison.previousExpensePaisa).toBe(100000);
    expect(wantOnly.momComparison.deltaPaisa).toBe(-5999);
    expect(wantOnly.momComparison.deltaPercent).toBe(-6);
    expect(wantOnly.momComparison.direction).toBe('down');

    // Consecutive overspend callout: ONLY sub-food (2 months: Jan 1000 > 400, Feb 550 > 400); uncapped sub-categories NEVER flagged!
    expect(wantOnly.consecutiveOverspendCallouts).toHaveLength(1);
    expect(wantOnly.consecutiveOverspendCallouts[0]?.subCategoryId).toBe('sub-food');
    expect(wantOnly.consecutiveOverspendCallouts[0]?.consecutiveMonths).toBe(2);
  });

  it('builds 6M/1Y multi-month trends handling months earlier than M_0 cleanly with 0 flows and exact goal bar status', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-cash',
          name: 'Cash',
          openingBalancePaisa: 100000,
          openingEffectiveDate: '2026-01-01',
        }),
        makeWallet({
          id: 'w-sav',
          name: 'Savings',
          isOnBudget: false,
          containerType: 'savings',
          openingBalancePaisa: 500000,
          openingEffectiveDate: '2026-01-01',
        }),
      ],
      monthlyGoals: [
        makeMonthlyGoal({ id: 'g-jan', monthKey: '2026-01', baseSpendingLimitPaisa: 50000 }),
        makeMonthlyGoal({
          id: 'g-feb',
          monthKey: '2026-02',
          baseSpendingLimitPaisa: 50000,
          neutralizationMode: 'full',
        }),
      ],
      transactions: [
        makeTx({
          id: 'tx-jan',
          kind: 'expense',
          date: '2026-01-10',
          totalAmountPaisa: 60000,
          walletId: 'w-cash',
        }),
        makeTx({
          id: 'tx-sav',
          kind: 'transfer',
          date: '2026-02-05',
          totalAmountPaisa: 20000,
          walletId: 'w-cash',
          targetWalletId: 'w-sav',
        }),
      ],
    });

    const trend6 = computeMultiMonthTrend(snapshot, '2026-02', 6, {
      todayLocalDate: '2026-02-20',
    });
    expect(trend6.points.map((p) => p.monthKey)).toEqual([
      '2025-09',
      '2025-10',
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ]);
    // Pre-M_0 months are cleanly zeroed
    expect(trend6.points[0]?.totalIncomePaisa).toBe(0);
    expect(trend6.points[0]?.onBudgetExpensePaisa).toBe(0);
    expect(trend6.points[0]?.cumulativeTotalWealthSavingsPaisa).toBe(0);
    expect(trend6.points[0]?.goalBarStatus).toBe('no_limit');
    // Jan overspent -> neutralized in Feb; Feb on_track; cumulative savings 5000 -> 5200
    expect(trend6.points[4]?.goalBarStatus).toBe('neutralized');
    expect(trend6.points[4]?.cumulativeTotalWealthSavingsPaisa).toBe(500000);
    expect(trend6.points[5]?.goalBarStatus).toBe('on_track');
    expect(trend6.points[5]?.cumulativeTotalWealthSavingsPaisa).toBe(520000);

    const trend12 = computeMultiMonthTrend(snapshot, '2026-02', 12, {
      todayLocalDate: '2026-02-20',
    });
    expect(trend12.points).toHaveLength(12);
    expect(trend12.points[0]?.monthKey).toBe('2025-03');

    // Empty snapshot returns 6 zeroed points without throwing
    const emptyTrend = computeMultiMonthTrend(makeSnapshot(), '2026-02', 6, {
      todayLocalDate: '2026-02-20',
    });
    expect(emptyTrend.points).toHaveLength(6);
    expect(emptyTrend.points[5]?.goalBarStatus).toBe('no_limit');
    expect(emptyTrend.points[5]?.cumulativeTotalWealthSavingsPaisa).toBe(0);
  });

  it('evaluates Daily Trend spike flag strictly via exact BigInt (2n * amount > 3n * reference)', () => {
    // 28-day Feb 2026 with limit 28000 paisa -> dailyLimitLinePaisa = 1000 paisa exactly.
    // 1.5x boundary = 1500 paisa: 1500 is NOT a spike, 1501 IS a spike.
    const snapBoundary = makeSnapshot({
      wallets: [makeWallet({ id: 'w-cash', name: 'Cash', openingBalancePaisa: 100000 })],
      monthlyGoals: [
        makeMonthlyGoal({ id: 'g-feb', monthKey: '2026-02', baseSpendingLimitPaisa: 28000 }),
      ],
      transactions: [
        makeTx({
          id: 'tx-exact',
          kind: 'expense',
          date: '2026-02-01',
          totalAmountPaisa: 1500,
          walletId: 'w-cash',
        }),
        makeTx({
          id: 'tx-over',
          kind: 'expense',
          date: '2026-02-02',
          totalAmountPaisa: 1501,
          walletId: 'w-cash',
        }),
      ],
    });
    const res = computeMonthlyAnalytics(snapBoundary, '2026-02', { todayLocalDate: '2026-02-10' });
    expect(res.dailyLimitLinePaisa).toBe(1000);
    expect(res.dailyTrend[0]?.isSpike).toBe(false);
    expect(res.dailyTrend[1]?.isSpike).toBe(true);

    // effectiveLimit = 0 -> referenceLine = 0 -> never spikes
    const snapZeroLimit = makeSnapshot({
      wallets: [makeWallet({ id: 'w-cash', name: 'Cash', openingBalancePaisa: 100000 })],
      monthlyGoals: [
        makeMonthlyGoal({ id: 'g-feb', monthKey: '2026-02', baseSpendingLimitPaisa: 0 }),
      ],
      transactions: [
        makeTx({
          id: 'tx-1',
          kind: 'expense',
          date: '2026-02-01',
          totalAmountPaisa: 5000,
          walletId: 'w-cash',
        }),
      ],
    });
    const resZero = computeMonthlyAnalytics(snapZeroLimit, '2026-02', {
      todayLocalDate: '2026-02-10',
    });
    expect(resZero.dailyLimitLinePaisa).toBe(0);
    expect(resZero.dailyTrend[0]?.isSpike).toBe(false);
  });
});

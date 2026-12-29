import { describe, expect, it } from 'vitest';
import {
  computeEmergencyRunway,
  computeSinkingFunds,
} from '../../src/shared/accounting/savings-health.ts';
import {
  makeSavingsGoal,
  makeSnapshot,
  makeSplit,
  makeTx,
  makeWallet,
} from './accounting-fixtures.ts';

describe('Seam 5: Formula 6 (Emergency Runway & Sinking Funds)', () => {
  it('anchors Runway strictly to LiquidSavingsBalance across 0/1/2/3+ completed months with rational precision', () => {
    const baseWallets = [
      makeWallet({ id: 'w-cash', name: 'Cash', openingBalancePaisa: 5000000 }),
      makeWallet({
        id: 'w-sav',
        name: 'Liquid Savings',
        isOnBudget: false,
        containerType: 'savings',
        openingBalancePaisa: 900000, // ৳9,000 liquid
      }),
      makeWallet({
        id: 'w-inv',
        name: 'Investments',
        isOnBudget: false,
        containerType: 'investment',
        openingBalancePaisa: 5000000, // ৳50,000 illiquid (excluded from primary runway!)
      }),
    ];

    // 0 completed months -> null
    const snap0 = makeSnapshot({ wallets: baseWallets });
    const r0 = computeEmergencyRunway(snap0, '2026-01');
    expect(r0.liquidSavingsBalancePaisa).toBe(900000);
    expect(r0.avgMonthlyEssentialExpensePaisa).toBeNull();
    expect(r0.runwayMonths).toBeNull();
    expect(r0.totalWealthRunwayMonths).toBeNull();
    expect(r0.sampleMonths).toEqual([]);

    // 1 completed month (Jan essential = ৳3,000, want = ৳5,000 ignored)
    const snap1 = makeSnapshot({
      wallets: baseWallets,
      transactions: [
        makeTx({
          id: 't1',
          kind: 'expense',
          date: '2026-01-10',
          totalAmountPaisa: 300000,
          walletId: 'w-cash',
          necessity: 'essential',
        }),
        makeTx({
          id: 't2',
          kind: 'expense',
          date: '2026-01-12',
          totalAmountPaisa: 500000,
          walletId: 'w-cash',
          necessity: 'want',
        }),
      ],
    });
    const r1 = computeEmergencyRunway(snap1, '2026-02');
    expect(r1.sampleMonths).toEqual(['2026-01']);
    expect(r1.avgMonthlyEssentialExpensePaisa).toBe(300000);
    expect(r1.runwayMonths).toBe(3); // 9000 / 3000 = 3
    expect(r1.totalWealthRunwayMonths).toBe(19.67); // 59000 / 3000 = 19.666... -> 19.67

    // 4+ months with a zero-Essential gap month AND a split receipt (sum = ৳10,000 across last 3 active Essential months!)
    // Essential months: Jan=5000, Feb=2000, Mar=0 (skipped), Apr=3000 (split: 3000 ess + 2000 want), May=5000
    // Evaluating Jun: last 3 completed months with Essential > 0 are May (5000), Apr (3000), Feb (2000) -> sum = 10000
    // Exact avg = 10000 / 3 = 3333.33... -> rational runway = 9000 * 3 / 10000 = exact 2.7 (NO double rounding!)
    const snapMulti = makeSnapshot({
      wallets: baseWallets,
      transactions: [
        makeTx({
          id: 'm1',
          kind: 'expense',
          date: '2026-01-10',
          totalAmountPaisa: 500000,
          walletId: 'w-cash',
          necessity: 'essential',
        }),
        makeTx({
          id: 'm2',
          kind: 'expense',
          date: '2026-02-10',
          totalAmountPaisa: 200000,
          walletId: 'w-cash',
          necessity: 'essential',
        }),
        // Mar has ONLY Want expense -> excluded from Essential sample months
        makeTx({
          id: 'm3',
          kind: 'expense',
          date: '2026-03-10',
          totalAmountPaisa: 400000,
          walletId: 'w-cash',
          necessity: 'want',
        }),
        makeTx({
          id: 'm4',
          kind: 'expense',
          date: '2026-04-10',
          totalAmountPaisa: 500000,
          walletId: 'w-cash',
          isSplit: true,
        }),
        makeTx({
          id: 'm5',
          kind: 'expense',
          date: '2026-05-10',
          totalAmountPaisa: 500000,
          walletId: 'w-cash',
          necessity: 'essential',
        }),
        // Off-Budget fee (Essential) must NOT inflate On-Budget Essential runway baseline
        makeTx({
          id: 'm5-off',
          kind: 'expense',
          date: '2026-05-15',
          totalAmountPaisa: 900000,
          walletId: 'w-sav',
          necessity: 'essential',
        }),
      ],
      transactionSplits: [
        makeSplit({
          id: 'sp-1',
          transactionId: 'm4',
          subCategoryId: 'sub-food',
          amountPaisa: 300000,
          necessity: 'essential',
        }),
        makeSplit({
          id: 'sp-2',
          transactionId: 'm4',
          subCategoryId: 'sub-fun',
          amountPaisa: 200000,
          necessity: 'want',
        }),
      ],
    });
    const rMulti = computeEmergencyRunway(snapMulti, '2026-06');
    // Note: Off-budget charge deducted ৳9,000 from w-sav! So liquid savings = 9000 - 9000 = 0
    expect(rMulti.liquidSavingsBalancePaisa).toBe(0);
    expect(rMulti.runwayMonths).toBe(0);
    expect(rMulti.sampleMonths).toEqual(['2026-02', '2026-04', '2026-05']);
    expect(rMulti.avgMonthlyEssentialExpensePaisa).toBe(333333);

    // Repeat with w-sav opening ৳18,000 so after ৳9,000 off-budget charge liquid = ৳9,000 exact!
    const snapExact = makeSnapshot({
      ...snapMulti,
      wallets: baseWallets.map((w) =>
        w.id === 'w-sav' ? { ...w, openingBalancePaisa: 1800000 } : w,
      ),
    });
    const rExact = computeEmergencyRunway(snapExact, '2026-06');
    expect(rExact.liquidSavingsBalancePaisa).toBe(900000);
    expect(rExact.runwayMonths).toBe(2.7); // exact rational 9000 * 3 / 10000 = 2.7
  });

  it('computes Sinking Funds vs LiquidSavingsBalance with over-allocation warning, inclusive months, and archived exclusion', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-sav',
          name: 'Liquid Savings',
          isOnBudget: false,
          containerType: 'savings',
          openingBalancePaisa: 5000000, // ৳50,000 liquid
        }),
        makeWallet({
          id: 'w-inv',
          name: 'Investments',
          isOnBudget: false,
          containerType: 'investment',
          openingBalancePaisa: 4000000, // ৳40,000 investments (NOT counted for sinking funds!)
        }),
      ],
      savingsGoals: [
        // Remaining ৳10,000.01 (1000001 paisa) across 3 inclusive months (Dec, Jan, Feb) -> ceil(1000001 / 3) = 333334 paisa
        makeSavingsGoal({
          id: 'sg-laptop',
          name: 'Laptop',
          targetAmountPaisa: 3000001,
          allocatedAmountPaisa: 2000000,
          targetDate: '2027-02-28',
        }),
        // Fully funded -> monthlyRequired = 0
        makeSavingsGoal({
          id: 'sg-emerg',
          name: 'Emergency',
          targetAmountPaisa: 3500000,
          allocatedAmountPaisa: 3500000,
          targetDate: '2026-12-31',
        }),
        // Past due / no targetDate
        makeSavingsGoal({
          id: 'sg-flex',
          name: 'Flexible',
          targetAmountPaisa: 1000000,
          allocatedAmountPaisa: 500000,
          targetDate: null,
        }),
        // Archived -> excluded from totals (Open Question #4 confirmed)
        makeSavingsGoal({
          id: 'sg-arch',
          name: 'Old Trip',
          targetAmountPaisa: 2000000,
          allocatedAmountPaisa: 2000000,
          isArchived: true,
        }),
        // Soft-deleted -> excluded
        makeSavingsGoal({
          id: 'sg-del',
          name: 'Deleted',
          targetAmountPaisa: 900000,
          allocatedAmountPaisa: 900000,
          deletedAt: '2026-12-01T00:00:00.000Z',
        }),
      ],
    });

    const sf = computeSinkingFunds(snapshot, '2026-12');
    // Active allocated: 20000 + 35000 + 5000 = 60000 -> 6000000 vs 5000000 liquid!
    expect(sf.liquidSavingsBalancePaisa).toBe(5000000);
    expect(sf.totalAllocatedPaisa).toBe(6000000);
    expect(sf.unallocatedSavingsPaisa).toBe(-1000000);
    expect(sf.isOverAllocated).toBe(true);
    expect(sf.overAllocatedAmountPaisa).toBe(1000000);
    expect(sf.goals).toHaveLength(3);

    const laptop = sf.goals.find((g) => g.goalId === 'sg-laptop');
    expect(laptop?.remainingNeededPaisa).toBe(1000001);
    expect(laptop?.remainingMonths).toBe(3); // Dec 2026, Jan 2027, Feb 2027 inclusive
    expect(laptop?.monthlyRequiredPaisa).toBe(333334); // exact ceil(1000001 / 3)

    const emerg = sf.goals.find((g) => g.goalId === 'sg-emerg');
    expect(emerg?.remainingNeededPaisa).toBe(0);
    expect(emerg?.monthlyRequiredPaisa).toBe(0);
    expect(emerg?.progressPercent).toBe(100);

    const flex = sf.goals.find((g) => g.goalId === 'sg-flex');
    expect(flex?.remainingMonths).toBeNull();
    expect(flex?.monthlyRequiredPaisa).toBeNull();
    expect(flex?.progressPercent).toBe(50);
  });
});

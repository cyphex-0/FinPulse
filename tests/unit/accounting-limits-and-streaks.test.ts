import { describe, expect, it } from 'vitest';
import { computeSpendingLimitsAndStreaks } from '../../src/shared/accounting/limits-and-streaks.ts';
import { makeMonthlyGoal, makeSnapshot, makeTx, makeWallet } from './accounting-fixtures.ts';

describe('Seam 4: Formulas 3 & 4 (limits, neutralization, SafeDailySpend, dual streaks)', () => {
  it('matches PRD Journey 4 (full, partial, fresh_start, pending_review, backdated cascade)', () => {
    const baseWallets = [makeWallet({ id: 'w-cash', name: 'Cash', openingBalancePaisa: 500000 })];
    const baseTx = [
      makeTx({
        id: 'tx-jan-1',
        kind: 'expense',
        date: '2026-01-15',
        totalAmountPaisa: 60000, // ৳600 spent in Jan
        walletId: 'w-cash',
      }),
    ];

    // Full Neutralize
    const snapFull = makeSnapshot({
      wallets: baseWallets,
      transactions: baseTx,
      monthlyGoals: [
        makeMonthlyGoal({ id: 'g-jan', monthKey: '2026-01', baseSpendingLimitPaisa: 50000 }),
        makeMonthlyGoal({
          id: 'g-feb',
          monthKey: '2026-02',
          baseSpendingLimitPaisa: 50000,
          neutralizationMode: 'full',
        }),
      ],
    });
    const janFull = computeSpendingLimitsAndStreaks(snapFull, '2026-01', {
      todayLocalDate: '2026-02-05',
    });
    expect(janFull.currentLimit.rawOverspendPaisa).toBe(10000);
    expect(janFull.currentLimit.alertTier).toBe('overspent');
    expect(janFull.currentLimit.overspendBadge).toEqual({
      overspentAmountPaisa: 10000,
      status: 'neutralized',
      neutralizedInMonth: '2026-02',
      neutralizedAmountPaisa: 10000,
    });

    const febFull = computeSpendingLimitsAndStreaks(snapFull, '2026-02', {
      todayLocalDate: '2026-02-05',
    });
    expect(febFull.currentLimit.carriedOverspendFromPrevPaisa).toBe(10000);
    expect(febFull.currentLimit.effectiveLimitPaisa).toBe(40000);

    // Partial Neutralize (৳50)
    const snapPartial = makeSnapshot({
      ...snapFull,
      monthlyGoals: [
        makeMonthlyGoal({ id: 'g-jan', monthKey: '2026-01', baseSpendingLimitPaisa: 50000 }),
        makeMonthlyGoal({
          id: 'g-feb',
          monthKey: '2026-02',
          baseSpendingLimitPaisa: 50000,
          neutralizationMode: 'partial',
          manualPartialNeutralizePaisa: 5000,
        }),
      ],
    });
    expect(
      computeSpendingLimitsAndStreaks(snapPartial, '2026-02', { todayLocalDate: '2026-02-05' })
        .currentLimit.effectiveLimitPaisa,
    ).toBe(45000);
    expect(
      computeSpendingLimitsAndStreaks(snapPartial, '2026-01', { todayLocalDate: '2026-02-05' })
        .currentLimit.overspendBadge,
    ).toEqual({
      overspentAmountPaisa: 10000,
      status: 'partial',
      neutralizedInMonth: '2026-02',
      neutralizedAmountPaisa: 5000,
    });

    // Fresh Start -> Unadjusted
    const snapFresh = makeSnapshot({
      ...snapFull,
      monthlyGoals: [
        makeMonthlyGoal({ id: 'g-jan', monthKey: '2026-01', baseSpendingLimitPaisa: 50000 }),
        makeMonthlyGoal({
          id: 'g-feb',
          monthKey: '2026-02',
          baseSpendingLimitPaisa: 50000,
          neutralizationMode: 'fresh_start',
        }),
      ],
    });
    expect(
      computeSpendingLimitsAndStreaks(snapFresh, '2026-02', { todayLocalDate: '2026-02-05' })
        .currentLimit.effectiveLimitPaisa,
    ).toBe(50000);
    expect(
      computeSpendingLimitsAndStreaks(snapFresh, '2026-01', { todayLocalDate: '2026-02-05' })
        .currentLimit.overspendBadge.status,
    ).toBe('unadjusted');

    // Mode 'none' after Feb started -> pending_review
    const snapNone = makeSnapshot({
      ...snapFull,
      monthlyGoals: [
        makeMonthlyGoal({ id: 'g-jan', monthKey: '2026-01', baseSpendingLimitPaisa: 50000 }),
        makeMonthlyGoal({
          id: 'g-feb',
          monthKey: '2026-02',
          baseSpendingLimitPaisa: 50000,
          neutralizationMode: 'none',
        }),
      ],
    });
    expect(
      computeSpendingLimitsAndStreaks(snapNone, '2026-01', { todayLocalDate: '2026-02-05' })
        .currentLimit.overspendBadge.status,
    ).toBe('pending_review');

    // Mode 'none' BEFORE Feb starts -> 'none' (next month hasn't started yet)
    expect(
      computeSpendingLimitsAndStreaks(snapNone, '2026-01', { todayLocalDate: '2026-01-25' })
        .currentLimit.overspendBadge.status,
    ).toBe('none');

    // Backdated ৳40 expense in January cascades February effective limit down to ৳360 (36000)
    const snapBackdated = makeSnapshot({
      ...snapFull,
      transactions: [
        ...baseTx,
        makeTx({
          id: 'tx-jan-back',
          kind: 'expense',
          date: '2026-01-20',
          totalAmountPaisa: 4000,
          walletId: 'w-cash',
        }),
      ],
    });
    const febAfter = computeSpendingLimitsAndStreaks(snapBackdated, '2026-02', {
      todayLocalDate: '2026-02-05',
    });
    expect(febAfter.currentLimit.carriedOverspendFromPrevPaisa).toBe(14000);
    expect(febAfter.currentLimit.effectiveLimitPaisa).toBe(36000);
  });

  it('expires overspend across unset month and enforces no double-spill when Carried > BaseLimit', () => {
    const wallets = [makeWallet({ id: 'w-cash', name: 'Cash', openingBalancePaisa: 500000 })];

    // Unset month expiration: Jan overspends ৳100, Feb has NO limit, Mar has ৳500 full -> Mar stays ৳500!
    const snapExpire = makeSnapshot({
      wallets,
      transactions: [
        makeTx({
          id: 'tx-jan',
          kind: 'expense',
          date: '2026-01-10',
          totalAmountPaisa: 60000,
          walletId: 'w-cash',
        }),
      ],
      monthlyGoals: [
        makeMonthlyGoal({ id: 'g-jan', monthKey: '2026-01', baseSpendingLimitPaisa: 50000 }),
        makeMonthlyGoal({
          id: 'g-mar',
          monthKey: '2026-03',
          baseSpendingLimitPaisa: 50000,
          neutralizationMode: 'full',
        }),
      ],
    });
    expect(
      computeSpendingLimitsAndStreaks(snapExpire, '2026-01', { todayLocalDate: '2026-03-01' })
        .currentLimit.overspendBadge.status,
    ).toBe('expired');
    expect(
      computeSpendingLimitsAndStreaks(snapExpire, '2026-03', { todayLocalDate: '2026-03-01' })
        .currentLimit.effectiveLimitPaisa,
    ).toBe(50000);

    // No double-spill: Jan base 500, spend 1200 -> raw 700. Feb base 500, full -> effective 0 (overflow 200 NOT re-carried!)
    // Feb actual spend 100 -> Feb raw overspend = 100 (NOT 300). Mar base 500, full -> effective 400.
    const snapNoDoubleSpill = makeSnapshot({
      wallets,
      transactions: [
        makeTx({
          id: 'tx-jan',
          kind: 'expense',
          date: '2026-01-10',
          totalAmountPaisa: 120000,
          walletId: 'w-cash',
        }),
        makeTx({
          id: 'tx-feb',
          kind: 'expense',
          date: '2026-02-10',
          totalAmountPaisa: 10000,
          walletId: 'w-cash',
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
        makeMonthlyGoal({
          id: 'g-mar',
          monthKey: '2026-03',
          baseSpendingLimitPaisa: 50000,
          neutralizationMode: 'full',
        }),
      ],
    });
    const feb = computeSpendingLimitsAndStreaks(snapNoDoubleSpill, '2026-02', {
      todayLocalDate: '2026-03-01',
    });
    expect(feb.currentLimit.effectiveLimitPaisa).toBe(0);
    expect(feb.currentLimit.absorbedOverflowPaisa).toBe(20000);
    expect(feb.currentLimit.rawOverspendPaisa).toBe(10000);

    const jan = computeSpendingLimitsAndStreaks(snapNoDoubleSpill, '2026-01', {
      todayLocalDate: '2026-03-01',
    });
    expect(jan.currentLimit.overspendBadge).toEqual({
      overspentAmountPaisa: 70000,
      status: 'neutralized',
      neutralizedInMonth: '2026-02',
      neutralizedAmountPaisa: 70000,
    });

    const mar = computeSpendingLimitsAndStreaks(snapNoDoubleSpill, '2026-03', {
      todayLocalDate: '2026-03-01',
    });
    expect(mar.currentLimit.carriedOverspendFromPrevPaisa).toBe(10000);
    expect(mar.currentLimit.effectiveLimitPaisa).toBe(40000);
  });

  it('computes SafeDailySpend floor, D_rem >= 1, EffectiveLimit=0, and exact BigInt tiered alerts', () => {
    const wallets = [makeWallet({ id: 'w-cash', name: 'Cash', openingBalancePaisa: 500000 })];

    const makeLimitSnap = (limit: number, spent: number) =>
      makeSnapshot({
        wallets,
        monthlyGoals: [
          makeMonthlyGoal({ id: 'g-dec', monthKey: '2026-12', baseSpendingLimitPaisa: limit }),
        ],
        transactions:
          spent > 0
            ? [
                makeTx({
                  id: 'tx-1',
                  kind: 'expense',
                  date: '2026-12-01',
                  totalAmountPaisa: spent,
                  walletId: 'w-cash',
                }),
              ]
            : [],
      });

    // <80% (7999 / 10000) -> on_track; D_rem on Dec 29 = 3 (29,30,31); floor(2001 / 3) = 667
    const under = computeSpendingLimitsAndStreaks(makeLimitSnap(10000, 7999), '2026-12', {
      todayLocalDate: '2026-12-29',
    });
    expect(under.currentLimit.alertTier).toBe('on_track');
    expect(under.currentLimit.remainingDays).toBe(3);
    expect(under.currentLimit.safeDailySpendPaisa).toBe(667);

    // Integer floor check: floor(100 / 3) = 33 (NOT 34)
    const floorCheck = computeSpendingLimitsAndStreaks(makeLimitSnap(100, 0), '2026-12', {
      todayLocalDate: '2026-12-29',
    });
    expect(floorCheck.currentLimit.safeDailySpendPaisa).toBe(33);

    // Exact 80% -> warning
    expect(
      computeSpendingLimitsAndStreaks(makeLimitSnap(10000, 8000), '2026-12', {
        todayLocalDate: '2026-12-29',
      }).currentLimit.alertTier,
    ).toBe('warning');

    // Exact 100% -> warning
    expect(
      computeSpendingLimitsAndStreaks(makeLimitSnap(10000, 10000), '2026-12', {
        todayLocalDate: '2026-12-29',
      }).currentLimit.alertTier,
    ).toBe('warning');

    // >100% (10001 / 10000) -> overspent, safeDailySpend = 0
    const over = computeSpendingLimitsAndStreaks(makeLimitSnap(10000, 10001), '2026-12', {
      todayLocalDate: '2026-12-29',
    });
    expect(over.currentLimit.alertTier).toBe('overspent');
    expect(over.currentLimit.rawOverspendPaisa).toBe(1);
    expect(over.currentLimit.safeDailySpendPaisa).toBe(0);

    // EffectiveLimit = 0: 0 spent -> on_track, 1 paisa spent -> overspent
    expect(
      computeSpendingLimitsAndStreaks(makeLimitSnap(0, 0), '2026-12', {
        todayLocalDate: '2026-12-29',
      }).currentLimit.alertTier,
    ).toBe('on_track');
    expect(
      computeSpendingLimitsAndStreaks(makeLimitSnap(0, 1), '2026-12', {
        todayLocalDate: '2026-12-29',
      }).currentLimit.alertTier,
    ).toBe('overspent');
  });

  it('tracks independent closed-month Limit and Savings streaks while skipping unset months', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({ id: 'w-cash', name: 'Cash', openingBalancePaisa: 1000000 }),
        makeWallet({
          id: 'w-sav',
          name: 'Savings',
          isOnBudget: false,
          containerType: 'savings',
          openingBalancePaisa: 0,
        }),
      ],
      monthlyGoals: [
        // Jan: Limit 500 (spent 600 -> FAIL), Savings target 1000 (saved 1000 -> PASS)
        makeMonthlyGoal({
          id: 'g-1',
          monthKey: '2026-01',
          baseSpendingLimitPaisa: 50000,
          savingsTargetPaisa: 100000,
        }),
        // Feb: Limit 500 (spent 300 -> PASS), Savings target NULL (SKIP)
        makeMonthlyGoal({
          id: 'g-2',
          monthKey: '2026-02',
          baseSpendingLimitPaisa: 50000,
          savingsTargetPaisa: null,
          neutralizationMode: 'fresh_start',
        }),
        // Mar: Limit NULL (SKIP), Savings target 1000 (saved 1200 -> PASS)
        makeMonthlyGoal({
          id: 'g-3',
          monthKey: '2026-03',
          baseSpendingLimitPaisa: null,
          savingsTargetPaisa: 100000,
        }),
        // Apr: Limit 500 (spent 400 -> PASS), Savings target 1000 (saved 500 -> FAIL)
        makeMonthlyGoal({
          id: 'g-4',
          monthKey: '2026-04',
          baseSpendingLimitPaisa: 50000,
          savingsTargetPaisa: 100000,
        }),
        // May (active, NOT counted in closed-month streaks): Limit 500 (spent 900), Target 1000 (saved 0)
        makeMonthlyGoal({
          id: 'g-5',
          monthKey: '2026-05',
          baseSpendingLimitPaisa: 50000,
          savingsTargetPaisa: 100000,
        }),
      ],
      transactions: [
        makeTx({
          id: 'e-1',
          kind: 'expense',
          date: '2026-01-10',
          totalAmountPaisa: 60000,
          walletId: 'w-cash',
        }),
        makeTx({
          id: 's-1',
          kind: 'transfer',
          date: '2026-01-15',
          totalAmountPaisa: 100000,
          walletId: 'w-cash',
          targetWalletId: 'w-sav',
        }),
        makeTx({
          id: 'e-2',
          kind: 'expense',
          date: '2026-02-10',
          totalAmountPaisa: 30000,
          walletId: 'w-cash',
        }),
        makeTx({
          id: 's-3',
          kind: 'transfer',
          date: '2026-03-15',
          totalAmountPaisa: 120000,
          walletId: 'w-cash',
          targetWalletId: 'w-sav',
        }),
        makeTx({
          id: 'e-4',
          kind: 'expense',
          date: '2026-04-10',
          totalAmountPaisa: 40000,
          walletId: 'w-cash',
        }),
        makeTx({
          id: 's-4',
          kind: 'transfer',
          date: '2026-04-15',
          totalAmountPaisa: 50000,
          walletId: 'w-cash',
          targetWalletId: 'w-sav',
        }),
        makeTx({
          id: 'e-5',
          kind: 'expense',
          date: '2026-05-10',
          totalAmountPaisa: 90000,
          walletId: 'w-cash',
        }),
      ],
    });

    const may = computeSpendingLimitsAndStreaks(snapshot, '2026-05', {
      todayLocalDate: '2026-05-15',
    });
    // Limit streak backwards from Apr: Apr PASS, Mar SKIP, Feb PASS, Jan FAIL -> 2
    expect(may.streaks.withinSpendingLimitStreak).toBe(2);
    // Savings streak backwards from Apr: Apr FAIL -> 0
    expect(may.streaks.metSavingsTargetStreak).toBe(0);

    // Viewed from Apr (closed months = Jan..Mar): Savings streak = Mar PASS, Feb SKIP, Jan PASS -> 2
    const apr = computeSpendingLimitsAndStreaks(snapshot, '2026-04', {
      todayLocalDate: '2026-04-15',
    });
    expect(apr.streaks.withinSpendingLimitStreak).toBe(1);
    expect(apr.streaks.metSavingsTargetStreak).toBe(2);
  });
});

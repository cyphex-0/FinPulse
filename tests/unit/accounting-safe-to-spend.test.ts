import { describe, expect, it } from 'vitest';
import { computeSafeToSpend } from '../../src/shared/accounting/recurring-and-safe-to-spend.ts';
import {
  makeOccurrence,
  makeRule,
  makeSnapshot,
  makeTx,
  makeWallet,
} from './accounting-fixtures.ts';

describe('Seam 3: computeSafeToSpend (Formula 2 & recurring reserves)', () => {
  it('reserves both reserve_manual and auto_deduct pending occurrences, excludes paid/skipped/linked-tx/paused', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-cash',
          name: 'Cash',
          openingBalancePaisa: 1000000, // ৳10,000
        }),
      ],
      recurringRules: [
        // reserve_manual, materialized pending with variable actualAmountPaisa override (৳1,200)
        makeRule({
          id: 'r-rent',
          title: 'Electricity',
          amountPaisa: 100000,
          subCategoryId: 'sub-elec',
          defaultWalletId: 'w-cash',
          frequency: 'monthly',
          dueDay: 10,
          anchorDate: '2026-01-10',
          mode: 'reserve_manual',
        }),
        // auto_deduct, unmaterialized -> virtually reserved (৳800)
        makeRule({
          id: 'r-wifi',
          title: 'Wi-Fi',
          amountPaisa: 80000,
          subCategoryId: 'sub-wifi',
          defaultWalletId: 'w-cash',
          frequency: 'monthly',
          dueDay: 15,
          anchorDate: '2026-01-15',
          mode: 'auto_deduct',
        }),
        // Paid occurrence -> excluded
        makeRule({
          id: 'r-phone',
          title: 'Mobile',
          amountPaisa: 30000,
          subCategoryId: 'sub-phone',
          defaultWalletId: 'w-cash',
          frequency: 'monthly',
          dueDay: 5,
          anchorDate: '2026-01-05',
          mode: 'reserve_manual',
        }),
        // Skipped occurrence -> excluded
        makeRule({
          id: 'r-gym',
          title: 'Gym',
          amountPaisa: 150000,
          subCategoryId: 'sub-gym',
          defaultWalletId: 'w-cash',
          frequency: 'monthly',
          dueDay: 20,
          anchorDate: '2026-01-20',
          mode: 'reserve_manual',
        }),
        // Materialized expense tx matching (ruleId, cycleKey) with no occurrence row -> excluded
        makeRule({
          id: 'r-cloud',
          title: 'Cloud Storage',
          amountPaisa: 25000,
          subCategoryId: 'sub-sub',
          defaultWalletId: 'w-cash',
          frequency: 'monthly',
          dueDay: 22,
          anchorDate: '2026-01-22',
          mode: 'auto_deduct',
        }),
        // Paused rule with existing pending occurrence -> excluded (Open Question #1 confirmed)
        makeRule({
          id: 'r-paused',
          title: 'Paused Magazine',
          amountPaisa: 50000,
          subCategoryId: 'sub-sub',
          defaultWalletId: 'w-cash',
          frequency: 'monthly',
          dueDay: 25,
          anchorDate: '2026-01-25',
          mode: 'reserve_manual',
          isPaused: true,
        }),
        // Soft-deleted rule -> excluded (even with pending occurrence)
        makeRule({
          id: 'r-del',
          title: 'Deleted',
          amountPaisa: 40000,
          subCategoryId: 'sub-sub',
          defaultWalletId: 'w-cash',
          frequency: 'monthly',
          dueDay: 12,
          anchorDate: '2026-01-12',
          deletedAt: '2026-01-02T00:00:00.000Z',
        }),
      ],
      recurringOccurrences: [
        makeOccurrence({
          id: 'occ-del-rule',
          ruleId: 'r-del',
          cycleKey: '2026-02',
          scheduledDate: '2026-02-12',
          status: 'pending',
        }),
        makeOccurrence({
          id: 'occ-elec',
          ruleId: 'r-rent',
          cycleKey: '2026-02',
          scheduledDate: '2026-02-10',
          status: 'pending',
          actualAmountPaisa: 120000, // ৳1,200
        }),
        makeOccurrence({
          id: 'occ-phone',
          ruleId: 'r-phone',
          cycleKey: '2026-02',
          scheduledDate: '2026-02-05',
          status: 'paid',
          actualAmountPaisa: 30000,
        }),
        makeOccurrence({
          id: 'occ-gym',
          ruleId: 'r-gym',
          cycleKey: '2026-02',
          scheduledDate: '2026-02-20',
          status: 'skipped',
        }),
        makeOccurrence({
          id: 'occ-paused',
          ruleId: 'r-paused',
          cycleKey: '2026-02',
          scheduledDate: '2026-02-25',
          status: 'pending',
        }),
      ],
      transactions: [
        makeTx({
          id: 'tx-cloud',
          kind: 'expense',
          date: '2026-02-22',
          totalAmountPaisa: 25000,
          walletId: 'w-cash',
          recurringRuleId: 'r-cloud',
          recurringCycleKey: '2026-02',
        }),
      ],
    });

    const feb = computeSafeToSpend(snapshot, '2026-02');
    // Balance: 10000 - 250 (paid cloud tx) = 9750 -> 975000
    // Reserved: 1200 (elec override) + 800 (wifi unmaterialized auto_deduct) = 2000 -> 200000
    // SafeToSpend: 9750 - 2000 = 7750 -> 775000
    expect(feb.onBudgetBalancePaisa).toBe(975000);
    expect(feb.unpaidReservedFixedBillsPaisa).toBe(200000);
    expect(feb.safeToSpendPaisa).toBe(775000);
    expect(feb.reservedBills.map((b) => [b.ruleId, b.amountPaisa, b.isVirtual])).toEqual([
      ['r-rent', 120000, false],
      ['r-wifi', 80000, true],
    ]);
  });

  it('handles Weekly 5x occurrences, Quarterly/Yearly due-month-only isolation, and Feb 28/29 clamping', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-cash',
          name: 'Cash',
          openingBalancePaisa: 2000000, // ৳20,000
        }),
      ],
      recurringRules: [
        // Weekly anchored Wed 2026-12-02 -> 5 occurrences in Dec 2026 × ৳100 = ৳500
        makeRule({
          id: 'r-week',
          title: 'Weekly Allowance',
          amountPaisa: 10000,
          subCategoryId: 'sub-a',
          defaultWalletId: 'w-cash',
          frequency: 'weekly',
          dueDay: 2,
          anchorDate: '2026-12-02',
        }),
        // Quarterly anchored 2026-01-31 -> due Jan, Apr, Jul, Oct (NOT Dec, NOT Feb)
        makeRule({
          id: 'r-qtr',
          title: 'Quarterly Tax',
          amountPaisa: 300000,
          subCategoryId: 'sub-a',
          defaultWalletId: 'w-cash',
          frequency: 'quarterly',
          dueDay: 31,
          anchorDate: '2026-01-31',
        }),
        // Yearly anchored 2024-02-29 -> due only in Feb (clamped to Feb 28 in 2026, Feb 29 in 2028)
        makeRule({
          id: 'r-yr',
          title: 'Domain Renewal',
          amountPaisa: 150000,
          subCategoryId: 'sub-a',
          defaultWalletId: 'w-cash',
          frequency: 'yearly',
          dueDay: 29,
          anchorDate: '2024-02-29',
        }),
      ],
    });

    // Dec 2026: only weekly 5 × 100 = 500
    const dec = computeSafeToSpend(snapshot, '2026-12');
    expect(dec.reservedBills).toHaveLength(5);
    expect(dec.unpaidReservedFixedBillsPaisa).toBe(50000);

    // Feb 2026 (non-leap): yearly clamped to 2026-02-28 (1500); quarterly NOT due
    const feb26 = computeSafeToSpend(snapshot, '2026-02');
    expect(feb26.reservedBills).toHaveLength(1);
    expect(feb26.reservedBills[0]?.scheduledDate).toBe('2026-02-28');
    expect(feb26.unpaidReservedFixedBillsPaisa).toBe(150000);

    // Feb 2028 (leap): weekly (4 occurrences in Feb 2028: 2,9,16,23) + yearly clamped to 2028-02-29
    const feb28 = computeSafeToSpend(snapshot, '2028-02');
    expect(feb28.reservedBills.find((b) => b.ruleId === 'r-yr')?.scheduledDate).toBe('2028-02-29');
    expect(feb28.reservedBills.filter((b) => b.ruleId === 'r-week')).toHaveLength(4);
    expect(feb28.unpaidReservedFixedBillsPaisa).toBe(190000); // 4*100 + 1500

    // Apr 2026: quarterly due clamped to 2026-04-30 (3000)
    const apr26 = computeSafeToSpend(snapshot, '2026-04');
    expect(apr26.reservedBills).toHaveLength(1);
    expect(apr26.reservedBills[0]?.scheduledDate).toBe('2026-04-30');
    expect(apr26.unpaidReservedFixedBillsPaisa).toBe(300000);
  });

  it('excludes prior-month overdue bills from SafeToSpend_M and allows negative SafeToSpend without clamping', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-cash',
          name: 'Cash',
          openingBalancePaisa: 50000, // ৳500
        }),
      ],
      recurringRules: [
        makeRule({
          id: 'r-rent',
          title: 'Rent',
          amountPaisa: 100000, // ৳1,000
          subCategoryId: 'sub-rent',
          defaultWalletId: 'w-cash',
          frequency: 'monthly',
          dueDay: 5,
          anchorDate: '2026-01-05',
        }),
      ],
      recurringOccurrences: [
        // Prior-month overdue January rent -> NOT deducted from Feb SafeToSpend!
        makeOccurrence({
          id: 'occ-jan',
          ruleId: 'r-rent',
          cycleKey: '2026-01',
          scheduledDate: '2026-01-05',
          status: 'pending',
        }),
      ],
    });

    const feb = computeSafeToSpend(snapshot, '2026-02');
    // Only February rent (৳1,000) reserves against ৳500 balance -> -৳500 (never clamped!)
    expect(feb.unpaidReservedFixedBillsPaisa).toBe(100000);
    expect(feb.safeToSpendPaisa).toBe(-50000);
    expect(feb.overduePriorMonthBills).toEqual([
      {
        occurrenceId: 'occ-jan',
        ruleId: 'r-rent',
        title: 'Rent',
        cycleKey: '2026-01',
        scheduledDate: '2026-01-05',
        amountPaisa: 100000,
        mode: 'reserve_manual',
      },
    ]);
  });
});

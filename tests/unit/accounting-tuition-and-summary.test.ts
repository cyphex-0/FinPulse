import { describe, expect, it } from 'vitest';
import {
  computeFullAccountingState,
  computeMonthlySummary,
  computeTuitionBoard,
} from '../../src/shared/accounting/index.ts';
import {
  makeCategory,
  makeMonthlyGoal,
  makeRule,
  makeSavingsGoal,
  makeSnapshot,
  makeStudent,
  makeTx,
  makeWallet,
} from './accounting-fixtures.ts';

describe('Seam 7: computeTuitionBoard & computeMonthlySummary orchestrator', () => {
  it('transitions Tuition UNPAID -> PARTIAL -> PAID -> PARTIAL -> UNPAID, counts Off-Budget tuition, and preserves archived students in past months', () => {
    const wallets = [
      makeWallet({ id: 'w-cash', name: 'Cash', openingBalancePaisa: 100000 }),
      makeWallet({
        id: 'w-sav',
        name: 'Savings',
        isOnBudget: false,
        containerType: 'savings',
        openingBalancePaisa: 500000,
      }),
    ];
    const students = [
      makeStudent({
        id: 'st-a',
        name: 'Arafat',
        monthlyFeePaisa: 500000, // ৳5,000
        expectedSalaryDay: 5,
      }),
      makeStudent({
        id: 'st-b',
        name: 'Bithi',
        monthlyFeePaisa: 300000, // ৳3,000
        expectedSalaryDay: 10,
        isArchived: true,
        archivedFromMonth: '2026-03', // visible in Feb, hidden from Mar onward
      }),
      makeStudent({
        id: 'st-del',
        name: 'Deleted',
        monthlyFeePaisa: 200000,
        deletedAt: '2026-02-01T00:00:00.000Z',
      }),
    ];

    // Step 1: UNPAID
    const sUnpaid = makeSnapshot({ wallets, tuitionStudents: students });
    const bUnpaid = computeTuitionBoard(sUnpaid, '2026-02');
    expect(bUnpaid.students).toHaveLength(2);
    expect(bUnpaid.students.find((s) => s.studentId === 'st-a')?.status).toBe('UNPAID');
    expect(bUnpaid.expectedTotalPaisa).toBe(800000);
    expect(bUnpaid.receivedTotalPaisa).toBe(0);
    expect(bUnpaid.pendingTotalPaisa).toBe(800000);
    expect(bUnpaid.unpaidCount).toBe(2);

    // Step 2: PARTIAL (৳2,000 into Cash)
    const txPartial = makeTx({
      id: 'tx-t1',
      kind: 'income',
      date: '2026-02-05',
      totalAmountPaisa: 200000,
      walletId: 'w-cash',
      subCategoryId: 'sub-tuition',
      tuitionStudentId: 'st-a',
    });
    const bPartial = computeTuitionBoard(
      makeSnapshot({ wallets, tuitionStudents: students, transactions: [txPartial] }),
      '2026-02',
    );
    expect(bPartial.students.find((s) => s.studentId === 'st-a')?.status).toBe('PARTIAL');
    expect(bPartial.students.find((s) => s.studentId === 'st-a')?.remainingPaisa).toBe(300000);
    expect(bPartial.partialCount).toBe(1);

    // Step 3: PAID via second payment straight into Off-Budget Savings (৳3,000)
    const txSav = makeTx({
      id: 'tx-t2',
      kind: 'income',
      date: '2026-02-12',
      totalAmountPaisa: 300000,
      walletId: 'w-sav',
      subCategoryId: 'sub-tuition',
      tuitionStudentId: 'st-a',
    });
    const bPaid = computeTuitionBoard(
      makeSnapshot({ wallets, tuitionStudents: students, transactions: [txPartial, txSav] }),
      '2026-02',
    );
    expect(bPaid.students.find((s) => s.studentId === 'st-a')?.status).toBe('PAID');
    expect(bPaid.students.find((s) => s.studentId === 'st-a')?.receivedPaisa).toBe(500000);
    expect(bPaid.students.find((s) => s.studentId === 'st-a')?.linkedTransactionIds).toEqual([
      'tx-t1',
      'tx-t2',
    ]);
    expect(bPaid.paidCount).toBe(1);

    // Step 4: Edit tx-t1 down to ৳1,000 -> reverts to PARTIAL (৳4,000 < ৳5,000)
    const bEdited = computeTuitionBoard(
      makeSnapshot({
        wallets,
        tuitionStudents: students,
        transactions: [{ ...txPartial, totalAmountPaisa: 100000 }, txSav],
      }),
      '2026-02',
    );
    expect(bEdited.students.find((s) => s.studentId === 'st-a')?.status).toBe('PARTIAL');
    expect(bEdited.students.find((s) => s.studentId === 'st-a')?.remainingPaisa).toBe(100000);

    // Step 5: Soft-delete both -> reverts to UNPAID
    const bDeleted = computeTuitionBoard(
      makeSnapshot({
        wallets,
        tuitionStudents: students,
        transactions: [
          { ...txPartial, deletedAt: '2026-02-15T00:00:00.000Z' },
          { ...txSav, deletedAt: '2026-02-15T00:00:00.000Z' },
        ],
      }),
      '2026-02',
    );
    expect(bDeleted.students.find((s) => s.studentId === 'st-a')?.status).toBe('UNPAID');

    // Step 6: Archived student Bithi preserved in Feb 2026, hidden in Mar 2026
    const bMar = computeTuitionBoard(sUnpaid, '2026-03');
    expect(bMar.students.map((s) => s.studentId)).toEqual(['st-a']);
    expect(bMar.expectedTotalPaisa).toBe(500000);

    // Step 7: Unarchived student with stale archivedFromMonth remains visible; archived without archivedFromMonth stays hidden; overpaid is PAID with remaining 0
    const bEdge = computeTuitionBoard(
      makeSnapshot({
        wallets,
        tuitionStudents: [
          makeStudent({
            id: 'st-unarch',
            name: 'Unarchived',
            monthlyFeePaisa: 100000,
            isArchived: false,
            archivedFromMonth: '2026-01',
          }),
          makeStudent({
            id: 'st-arch-null',
            name: 'Archived No Month',
            monthlyFeePaisa: 100000,
            isArchived: true,
            archivedFromMonth: null,
          }),
        ],
        transactions: [
          makeTx({
            id: 'tx-overpay',
            kind: 'income',
            date: '2026-03-05',
            totalAmountPaisa: 150000,
            walletId: 'w-cash',
            subCategoryId: 'sub-tuition',
            tuitionStudentId: 'st-unarch',
          }),
        ],
      }),
      '2026-03',
    );
    expect(bEdge.students).toHaveLength(1);
    expect(bEdge.students[0]?.studentId).toBe('st-unarch');
    expect(bEdge.students[0]?.status).toBe('PAID');
    expect(bEdge.students[0]?.remainingPaisa).toBe(0);
  });

  it('handles empty snapshot and monthKey earlier than M_0 cleanly without throwing', () => {
    const emptySummary = computeMonthlySummary(makeSnapshot(), '2026-01', {
      todayLocalDate: '2026-01-15',
    });
    expect(emptySummary.cashflow.closingOnBudgetBalancePaisa).toBe(0);
    expect(emptySummary.cashflow.conservation.reconciliationDriftPaisa).toBe(0);
    expect(emptySummary.limits.alertTier).toBe('no_limit');
    expect(emptySummary.runway.runwayMonths).toBeNull();
    expect(emptySummary.tuition.students).toEqual([]);

    const emptyFull = computeFullAccountingState(makeSnapshot(), '2026-01', {
      todayLocalDate: '2026-01-15',
    });
    expect(emptyFull.savingsLedger).toEqual([]);
    expect(emptyFull.trend6M.points).toHaveLength(6);
    expect(emptyFull.trend12M.points).toHaveLength(12);

    // Month strictly earlier than M_0 (wallet opens 2026-05, query 2026-04)
    const preM0 = computeMonthlySummary(
      makeSnapshot({
        wallets: [
          makeWallet({
            id: 'w-cash',
            name: 'Cash',
            openingBalancePaisa: 50000,
            openingEffectiveDate: '2026-05-01',
          }),
        ],
      }),
      '2026-04',
      { todayLocalDate: '2026-04-15' },
    );
    expect(preM0.cashflow.closingOnBudgetBalancePaisa).toBe(0);
    expect(preM0.limits.alertTier).toBe('no_limit');
    expect(preM0.netWorth.baseNetWorthPaisa).toBe(0);
  });

  it('reconciles integrated computeMonthlySummary & computeFullAccountingState end-to-end', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-cash',
          name: 'মানিব্যাগ',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 50000, // ৳500
          openingEffectiveDate: '2026-01-01',
        }),
        makeWallet({
          id: 'w-sav',
          name: 'Savings',
          isOnBudget: false,
          containerType: 'savings',
          openingBalancePaisa: 4700000, // ৳47,000
          openingEffectiveDate: '2026-01-01',
        }),
      ],
      categories: [
        makeCategory({ id: 'cat-gen', name: 'General', role: 'expense' }),
        makeCategory({
          id: 'sub-food',
          name: 'Food',
          parentId: 'cat-gen',
          monthlyCapPaisa: 200000,
        }),
        makeCategory({ id: 'cat-inc', name: 'Income', role: 'income' }),
        makeCategory({ id: 'sub-tuition', name: 'Tuition', parentId: 'cat-inc', role: 'income' }),
      ],
      tuitionStudents: [
        makeStudent({ id: 'st-1', name: 'Rafi', monthlyFeePaisa: 500000 }), // ৳5,000
      ],
      recurringRules: [
        makeRule({
          id: 'r-wifi',
          title: 'Wi-Fi',
          amountPaisa: 80000, // ৳800
          subCategoryId: 'sub-food',
          defaultWalletId: 'w-cash',
          frequency: 'monthly',
          dueDay: 15,
          anchorDate: '2026-01-15',
        }),
      ],
      monthlyGoals: [
        makeMonthlyGoal({
          id: 'g-feb',
          monthKey: '2026-02',
          baseSpendingLimitPaisa: 150000,
          savingsTargetPaisa: 300000,
        }),
      ],
      savingsGoals: [
        makeSavingsGoal({
          id: 'sg-1',
          name: 'Emergency',
          targetAmountPaisa: 6000000,
          allocatedAmountPaisa: 3000000,
        }),
      ],
      transactions: [
        // Jan essential expense ৳1,000 -> baseline for Feb Runway
        makeTx({
          id: 'tx-jan',
          kind: 'expense',
          date: '2026-01-10',
          totalAmountPaisa: 100000,
          walletId: 'w-cash',
          subCategoryId: 'sub-food',
          necessity: 'essential',
        }),
        // Feb tuition paid straight into Off-Budget Savings (৳5,000) -> 100% savings rate, PAID, On-Budget untouched!
        makeTx({
          id: 'tx-feb-tuition',
          kind: 'income',
          date: '2026-02-05',
          totalAmountPaisa: 500000,
          walletId: 'w-sav',
          subCategoryId: 'sub-tuition',
          tuitionStudentId: 'st-1',
        }),
      ],
    });

    const summary = computeMonthlySummary(snapshot, '2026-02', { todayLocalDate: '2026-02-10' });
    // Jan closing: 500 - 1000 = -500 -> Feb opening & closing On-Budget = -500 (-50000)
    expect(summary.cashflow.closingOnBudgetBalancePaisa).toBe(-50000);
    // Feb Off-Budget tuition: TotalIncome = 5000, Saved = 5000, Rate = 100%, Wealth = 52000
    expect(summary.cashflow.onBudgetIncomePaisa).toBe(0);
    expect(summary.cashflow.offBudgetIncomePaisa).toBe(500000);
    expect(summary.cashflow.totalIncomePaisa).toBe(500000);
    expect(summary.cashflow.savings.savingsRatePercent).toBe(100);
    expect(summary.cashflow.conservation.reconciliationDriftPaisa).toBe(0);
    expect(summary.tuition.students[0]?.status).toBe('PAID');
    // SafeToSpend: -500 - 800 (Wi-Fi) = -1300 (-130000)
    expect(summary.safeToSpend.safeToSpendPaisa).toBe(-130000);
    // Runway: 52000 / 1000 = 52 months
    expect(summary.runway.runwayMonths).toBe(52);
    // Sinking Funds: 52000 - 30000 = 22000 unallocated
    expect(summary.sinkingFunds.unallocatedSavingsPaisa).toBe(2200000);
    expect(summary.netWorth.baseNetWorthPaisa).toBe(5150000); // -500 + 52000 = 51500

    const full = computeFullAccountingState(snapshot, '2026-02', { todayLocalDate: '2026-02-10' });
    expect(full.savingsLedger.map((r) => r.monthKey)).toEqual(['2026-01', '2026-02']);
    expect(full.trend6M.points).toHaveLength(6);
    expect(full.trend12M.points).toHaveLength(12);
  });
});

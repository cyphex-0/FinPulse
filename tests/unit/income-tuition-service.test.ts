import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db';
import {
  createIncomeTransaction,
  findDefaultTuitionSubCategory,
  resolveDefaultIncomeWallet,
  updateIncludeDirectRepaymentsInMonthlySavings,
} from '../../src/client/features/income/income-service';
import {
  buildStarterOnboardingDraft,
  completeOnboarding,
} from '../../src/client/features/onboarding/onboarding-service';
import {
  restoreDeletedTransaction,
  softDeleteTransactionWithLinks,
  updateTransaction,
} from '../../src/client/features/transactions/transaction-service';
import { createTransferWithOptionalFee } from '../../src/client/features/transfers/transfer-service';
import {
  archiveTuitionStudent,
  computePendingTuitionItems,
  createTuitionStudent,
  resolveMarkTuitionPaidDefaults,
  softDeleteTuitionStudentIfUnreferenced,
  unarchiveTuitionStudent,
  updateTuitionStudent,
} from '../../src/client/features/tuition/tuition-service';
import { archiveOrDeleteWallet } from '../../src/client/features/wallets/wallet-service';
import { createSyncOutbox } from '../../src/client/sync/outbox';
import {
  computeMonthlyCashflowAndSavings,
  computeNetWorth,
} from '../../src/shared/accounting/ledger-and-balances';
import { computeTuitionBoard } from '../../src/shared/accounting/analytics-and-tuition';
import type { AccountingSnapshot } from '../../src/shared/accounting/types';

const openDbs: FinPulseDatabase[] = [];
const FIXED_NOW = new Date('2026-12-30T10:00:00.000Z');

async function seedWorkspace(name: string) {
  const db = createFinPulseDb(name, { indexedDB: new IDBFactory(), IDBKeyRange });
  openDbs.push(db);
  const outbox = createSyncOutbox(db, {
    getDeviceId: () => Promise.resolve('dev-p7-income'),
    now: () => FIXED_NOW,
  });

  const draft = buildStarterOnboardingDraft({
    currentMonthKey: '2026-12',
    deviceId: 'dev-p7-income',
    nowIso: FIXED_NOW.toISOString(),
  });

  const wallets = draft.wallets.map((w) => {
    if (w.name === 'মানিব্যাগ') return { ...w, openingBalancePaisa: 30000 }; // ৳300
    if (w.name === 'bKash') return { ...w, openingBalancePaisa: 20000 }; // ৳200
    if (w.name === 'Savings Wallet') return { ...w, openingBalancePaisa: 4700000 }; // ৳47,000
    return w;
  });

  await completeOnboarding(outbox, db, {
    currentMonthKey: '2026-12',
    wallets,
    categories: draft.categories,
  });

  const dbWallets = await db.wallets.toArray();
  const dbCats = await db.categories.toArray();
  const cash = dbWallets.find((w) => w.name === 'মানিব্যাগ');
  const bkash = dbWallets.find((w) => w.name === 'bKash');
  const savings = dbWallets.find((w) => w.name === 'Savings Wallet');
  const tuitionCat = findDefaultTuitionSubCategory(dbCats);
  const dividendCat = dbCats.find(
    (c) => c.parentId !== null && c.name === 'Bank Profit / Dividend',
  );
  const otherIncomeCat = dbCats.find((c) => c.parentId !== null && c.name === 'Other Income');

  if (!cash || !bkash || !savings || !tuitionCat || !dividendCat || !otherIncomeCat) {
    throw new Error('Expected starter wallets and income categories.');
  }

  return { db, outbox, cash, bkash, savings, tuitionCat, dividendCat, otherIncomeCat };
}

async function readSnapshot(db: FinPulseDatabase): Promise<AccountingSnapshot> {
  const [
    wallets,
    categories,
    transactions,
    transactionSplits,
    recurringRules,
    recurringOccurrences,
    tuitionStudents,
    contacts,
    debtEntries,
    monthlyGoals,
    savingsGoals,
    categoryReallocations,
    prefs,
  ] = await Promise.all([
    db.wallets.toArray(),
    db.categories.toArray(),
    db.transactions.toArray(),
    db.transactionSplits.toArray(),
    db.recurringRules.toArray(),
    db.recurringOccurrences.toArray(),
    db.tuitionStudents.toArray(),
    db.contacts.toArray(),
    db.debtEntries.toArray(),
    db.monthlyGoals.toArray(),
    db.savingsGoals.toArray(),
    db.categoryReallocations.toArray(),
    db.appPreferences.get('default'),
  ]);
  return {
    wallets,
    categories,
    transactions,
    transactionSplits,
    recurringRules,
    recurringOccurrences,
    tuitionStudents,
    contacts,
    debtEntries,
    monthlyGoals,
    savingsGoals,
    categoryReallocations,
    ...(prefs !== undefined && prefs.deletedAt === null
      ? {
          preferences: {
            microLeakageThresholdPaisa: prefs.microLeakageThresholdPaisa,
            microLeakageMode: prefs.microLeakageMode,
            includeDirectRepaymentsInMonthlySavings: prefs.includeDirectRepaymentsInMonthlySavings,
          },
        }
      : {}),
  };
}

describe('Phase 7 income & tuition services', () => {
  afterEach(async () => {
    await Promise.all(openDbs.splice(0).map((db) => db.delete()));
  });

  it('executes PRD Journey 3: ৳5,000 tuition Mark Paid -> PAID + On-Budget +৳5,000 -> transfer ৳3,000 to Savings -> Total Wealth ৳50,000', async () => {
    const { db, outbox, cash, savings, tuitionCat } = await seedWorkspace('j3-tuition');

    const student = await createTuitionStudent(outbox, db, {
      name: 'Arif',
      monthlyFeePaisa: 500000,
      expectedSalaryDay: 10,
      defaultWalletId: cash.id,
    });

    await createIncomeTransaction(outbox, db, {
      walletId: cash.id,
      totalAmountPaisa: 500000,
      date: '2026-12-10',
      subCategoryId: tuitionCat.id,
      tuitionStudentId: student.id,
      note: 'Arif — Tuition (Dec 2026)',
      tags: ['Tuition'],
    });

    const afterPaid = await readSnapshot(db);
    const boardAfterPaid = computeTuitionBoard(afterPaid, '2026-12');
    expect(boardAfterPaid.paidCount).toBe(1);
    expect(boardAfterPaid.receivedTotalPaisa).toBe(500000);
    expect(boardAfterPaid.students[0]?.status).toBe('PAID');

    const flowAfterPaid = computeMonthlyCashflowAndSavings(afterPaid, '2026-12');
    expect(flowAfterPaid.onBudgetIncomePaisa).toBe(500000);
    expect(flowAfterPaid.closingOnBudgetBalancePaisa).toBe(550000); // ৳500 opening + ৳5,000

    await createTransferWithOptionalFee(outbox, {
      sourceWallet: cash,
      targetWallet: savings,
      amountPaisa: 300000,
      date: '2026-12-11',
      note: 'Save tuition portion',
    });

    const finalSnap = await readSnapshot(db);
    const finalFlow = computeMonthlyCashflowAndSavings(finalSnap, '2026-12');
    expect(finalFlow.closingOnBudgetBalancePaisa).toBe(250000); // ৳2,500
    expect(finalFlow.savings.netSavingsPaisa).toBe(300000); // +৳3,000
    expect(finalFlow.totalWealthSavingsPaisa).toBe(5000000); // ৳50,000
    expect(finalFlow.conservation.reconciliationDriftPaisa).toBe(0);
  });

  it('logs direct Off-Budget Income (dividend / tuition) updating TotalIncome_M & SavedThisMonth_M without touching On-Budget cash', async () => {
    const { db, outbox, savings, tuitionCat, dividendCat } =
      await seedWorkspace('direct-offbudget-income');

    const student = await createTuitionStudent(outbox, db, {
      name: 'Nadia',
      monthlyFeePaisa: 400000,
      expectedSalaryDay: 5,
      defaultWalletId: savings.id,
    });

    // Tuition straight to Savings
    await createIncomeTransaction(outbox, db, {
      walletId: savings.id,
      totalAmountPaisa: 400000,
      date: '2026-12-05',
      subCategoryId: tuitionCat.id,
      tuitionStudentId: student.id,
    });

    // Bank profit / dividend straight to Savings
    await createIncomeTransaction(outbox, db, {
      walletId: savings.id,
      totalAmountPaisa: 120000,
      date: '2026-12-15',
      subCategoryId: dividendCat.id,
      note: 'Annual dividend',
    });

    const snap = await readSnapshot(db);
    const flow = computeMonthlyCashflowAndSavings(snap, '2026-12');
    const board = computeTuitionBoard(snap, '2026-12');

    expect(board.students[0]?.status).toBe('PAID');
    expect(flow.onBudgetIncomePaisa).toBe(0);
    expect(flow.offBudgetIncomePaisa).toBe(520000);
    expect(flow.totalIncomePaisa).toBe(520000);
    expect(flow.savings.savedThisMonthPaisa).toBe(520000);
    expect(flow.closingOnBudgetBalancePaisa).toBe(50000); // untouched ৳500
    expect(flow.totalWealthSavingsPaisa).toBe(5220000); // ৳47,000 + ৳5,200
    expect(flow.conservation.reconciliationDriftPaisa).toBe(0);
  });

  it('recomputes PARTIAL/PAID/UNPAID dynamically across History edits (preserving tuitionStudentId), delete, and Undo restore', async () => {
    const { db, outbox, cash, bkash, tuitionCat } = await seedWorkspace('tuition-dynamic');

    const student = await createTuitionStudent(outbox, db, {
      name: 'Sadia',
      monthlyFeePaisa: 500000,
      expectedSalaryDay: 31,
      defaultWalletId: bkash.id,
    });

    const created = await createIncomeTransaction(outbox, db, {
      walletId: bkash.id,
      totalAmountPaisa: 200000,
      date: '2026-12-20',
      subCategoryId: tuitionCat.id,
      tuitionStudentId: student.id,
      note: 'First installment',
    });

    let snap = await readSnapshot(db);
    let board = computeTuitionBoard(snap, '2026-12');
    expect(board.students[0]?.status).toBe('PARTIAL');
    expect(board.students[0]?.receivedPaisa).toBe(200000);
    expect(board.students[0]?.remainingPaisa).toBe(300000);

    // Partial pre-fill & archived default wallet fallback
    await archiveOrDeleteWallet(outbox, db, bkash.id);
    const liveWallets = await db.wallets.toArray();
    const defaults = resolveMarkTuitionPaidDefaults(
      student,
      board.students[0],
      liveWallets,
      await db.categories.toArray(),
      '2026-12',
      '2026-12-30',
    );
    expect(defaults.amountPaisa).toBe(300000); // pre-fills remaining balance!
    expect(defaults.walletId).toBe(cash.id); // fell back from archived bKash!
    expect(defaults.subCategoryId).toBe(tuitionCat.id);
    expect(defaults.date).toBe('2026-12-30');

    // Edit linked income in History (change amount, date, wallet, tags, note) -> tuitionStudentId MUST survive
    await updateTransaction(outbox, db, {
      id: created.transaction.id,
      walletId: cash.id,
      totalAmountPaisa: 500000,
      date: '2026-12-22',
      subCategoryId: tuitionCat.id,
      tags: ['updated-tag'],
      note: 'Updated to full fee',
    });

    const updatedTx = await db.transactions.get(created.transaction.id);
    expect(updatedTx?.tuitionStudentId).toBe(student.id);

    snap = await readSnapshot(db);
    board = computeTuitionBoard(snap, '2026-12');
    expect(board.students[0]?.status).toBe('PAID');
    expect(board.students[0]?.receivedPaisa).toBe(500000);

    // Delete from History -> reverts to UNPAID
    const undoPayload = await softDeleteTransactionWithLinks(outbox, db, created.transaction.id);
    if (undoPayload === null) {
      throw new Error('Expected Undo payload from deleting tuition income.');
    }
    snap = await readSnapshot(db);
    board = computeTuitionBoard(snap, '2026-12');
    expect(board.students[0]?.status).toBe('UNPAID');
    expect(board.students[0]?.receivedPaisa).toBe(0);

    // Undo restore -> reverts back to PAID
    await restoreDeletedTransaction(outbox, db, undoPayload);
    snap = await readSnapshot(db);
    board = computeTuitionBoard(snap, '2026-12');
    expect(board.students[0]?.status).toBe('PAID');
  });

  it('clamps expected salary day 31 in Feb (2026 non-leap / 2028 leap), preserves archived history, and guards referenced deletes', async () => {
    const { db, outbox, cash, tuitionCat } = await seedWorkspace('tuition-archive-clamp');

    const student = await createTuitionStudent(outbox, db, {
      name: 'Tanvir',
      monthlyFeePaisa: 350000,
      expectedSalaryDay: 31,
      defaultWalletId: cash.id,
    });

    let snap = await readSnapshot(db);
    const feb2026 = computePendingTuitionItems(snap, '2026-02', '2026-02-28');
    expect(feb2026.items[0]?.expectedDate).toBe('2026-02-28');
    expect(feb2026.items[0]?.isOverdue).toBe(false);
    expect(feb2026.items[0]?.daysUntilDue).toBe(0);

    const feb2028 = computePendingTuitionItems(snap, '2028-02', '2028-03-02');
    expect(feb2028.items[0]?.expectedDate).toBe('2028-02-29');
    expect(feb2028.items[0]?.isOverdue).toBe(true);
    expect(feb2028.items[0]?.daysUntilDue).toBe(-2);

    // Link a Nov 2026 income, then archive starting Dec 2026
    await createIncomeTransaction(outbox, db, {
      walletId: cash.id,
      totalAmountPaisa: 350000,
      date: '2026-11-28',
      subCategoryId: tuitionCat.id,
      tuitionStudentId: student.id,
    });

    // Referenced delete MUST be blocked
    await expect(softDeleteTuitionStudentIfUnreferenced(outbox, db, student.id)).rejects.toThrow(
      /Archive/,
    );

    await archiveTuitionStudent(outbox, db, student.id, '2026-12');
    snap = await readSnapshot(db);
    expect(computeTuitionBoard(snap, '2026-11').students).toHaveLength(1);
    expect(computeTuitionBoard(snap, '2026-11').students[0]?.status).toBe('PAID');
    expect(computeTuitionBoard(snap, '2026-12').students).toHaveLength(0);
    expect(computePendingTuitionItems(snap, '2026-12', '2026-12-30').pendingCount).toBe(0);

    // Unarchive restores student on Dec 2026 board
    await unarchiveTuitionStudent(outbox, db, student.id);
    await updateTuitionStudent(outbox, db, student.id, { monthlyFeePaisa: 400000 });
    snap = await readSnapshot(db);
    expect(computeTuitionBoard(snap, '2026-12').students[0]?.monthlyFeePaisa).toBe(400000);

    // Unreferenced student can be soft-deleted
    const unref = await createTuitionStudent(outbox, db, {
      name: 'Temp Student',
      monthlyFeePaisa: 100000,
      expectedSalaryDay: 15,
      defaultWalletId: null,
    });
    const deleted = await softDeleteTuitionStudentIfUnreferenced(outbox, db, unref.id);
    expect(deleted?.deletedAt).not.toBeNull();
  });

  it('supports split general income and persists PRD L157 preference toggle cleanly', async () => {
    const { db, outbox, cash, tuitionCat, otherIncomeCat } = await seedWorkspace('split-income');
    expect(resolveDefaultIncomeWallet(await db.wallets.toArray())?.id).toBe(cash.id);

    const res = await createIncomeTransaction(outbox, db, {
      walletId: cash.id,
      totalAmountPaisa: 100000,
      date: '2026-12-12',
      isSplit: true,
      tags: ['Freelance'],
      note: 'Mixed payout',
      splits: [
        { subCategoryId: tuitionCat.id, amountPaisa: 60000, note: 'Coaching' },
        { subCategoryId: otherIncomeCat.id, amountPaisa: 40000, note: 'Bonus' },
      ],
    });
    expect(res.transaction.isSplit).toBe(true);
    expect(res.splits).toHaveLength(2);

    const prefs = await updateIncludeDirectRepaymentsInMonthlySavings(outbox, db, true);
    expect(prefs.includeDirectRepaymentsInMonthlySavings).toBe(true);

    const snap = await readSnapshot(db);
    expect(snap.preferences?.includeDirectRepaymentsInMonthlySavings).toBe(true);
    expect(computeNetWorth(snap, { kind: 'month', monthKey: '2026-12' }).onBudgetTotalPaisa).toBe(
      150000,
    );
  });
});

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db';
import {
  addDebtEntry,
  createContactWithInitialDebt,
  partitionContactsByStatus,
  restoreDeletedDebtEntry,
  softDeleteDebtEntryWithCascade,
  updateContact,
  updateDebtEntryWithCascade,
} from '../../src/client/features/debts/debt-service';
import {
  buildHistorySearchIndex,
  createDefaultHistoryFilters,
  filterAndGroupTransactions,
} from '../../src/client/features/history/history-filter';
import {
  createIncomeTransaction,
  findDefaultTuitionSubCategory,
  updateIncludeDirectRepaymentsInMonthlySavings,
} from '../../src/client/features/income/income-service';
import {
  buildStarterOnboardingDraft,
  completeOnboarding,
} from '../../src/client/features/onboarding/onboarding-service';
import {
  restoreDeletedTransaction,
  softDeleteTransactionWithLinks,
} from '../../src/client/features/transactions/transaction-service';
import { createTuitionStudent } from '../../src/client/features/tuition/tuition-service';
import { createSyncOutbox } from '../../src/client/sync/outbox';
import {
  computeMonthlyCashflowAndSavings,
  computeNetWorth,
} from '../../src/shared/accounting/ledger-and-balances';
import { computeSpendingLimitsAndStreaks } from '../../src/shared/accounting/limits-and-streaks';
import type { AccountingSnapshot } from '../../src/shared/accounting/types';

const openDbs: FinPulseDatabase[] = [];
const FIXED_NOW = new Date('2026-12-30T11:00:00.000Z');

async function seedWorkspace(name: string) {
  const db = createFinPulseDb(name, { indexedDB: new IDBFactory(), IDBKeyRange });
  openDbs.push(db);
  const outbox = createSyncOutbox(db, {
    getDeviceId: () => Promise.resolve('dev-p7-debt'),
    now: () => FIXED_NOW,
  });

  const draft = buildStarterOnboardingDraft({
    currentMonthKey: '2026-12',
    deviceId: 'dev-p7-debt',
    nowIso: FIXED_NOW.toISOString(),
  });

  const wallets = draft.wallets.map((w) => {
    if (w.name === 'মানিব্যাগ') return { ...w, openingBalancePaisa: 1000000 }; // ৳10,000
    if (w.name === 'bKash') return { ...w, openingBalancePaisa: 200000 }; // ৳2,000
    if (w.name === 'Savings Wallet') return { ...w, openingBalancePaisa: 4700000 }; // ৳47,000
    return w;
  });

  await completeOnboarding(outbox, db, {
    currentMonthKey: '2026-12',
    wallets,
    categories: draft.categories,
    monthlyGoal: { baseSpendingLimitPaisa: 500000, savingsTargetPaisa: 300000 },
  });

  const dbWallets = await db.wallets.toArray();
  const dbCats = await db.categories.toArray();
  const cash = dbWallets.find((w) => w.name === 'মানিব্যাগ');
  const bkash = dbWallets.find((w) => w.name === 'bKash');
  const savings = dbWallets.find((w) => w.name === 'Savings Wallet');
  const tuitionCat = findDefaultTuitionSubCategory(dbCats);
  if (!cash || !bkash || !savings || !tuitionCat) {
    throw new Error('Expected starter wallets.');
  }
  return { db, outbox, cash, bkash, savings, tuitionCat };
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

describe('Phase 7 receivables & payables ledger service', () => {
  afterEach(async () => {
    await Promise.all(openDbs.splice(0).map((db) => db.delete()));
  });

  it('executes PRD Journey 5: Rahim owes ৳5,000, repays ৳3,000 directly into Off-Budget Savings with L157 toggle OFF vs ON', async () => {
    const { db, outbox, cash, savings } = await seedWorkspace('j5-rahim');

    // Rejects Off-Budget wallet on new_with_wallet (create & edit)
    const { contact, debtEntry: loan } = await createContactWithInitialDebt(outbox, db, {
      name: 'Rahim',
      direction: 'receivable',
      dueDate: '2027-01-15',
      eventType: 'new_with_wallet',
      amountPaisa: 500000,
      date: '2026-12-05',
      walletId: cash.id,
      note: 'Friend loan',
    });

    await expect(
      addDebtEntry(outbox, db, {
        contactId: contact.id,
        eventType: 'new_with_wallet',
        amountPaisa: 100000,
        date: '2026-12-06',
        walletId: savings.id,
      }),
    ).rejects.toThrow(/On-Budget/);

    await expect(
      updateDebtEntryWithCascade(outbox, db, loan.id, { walletId: savings.id }),
    ).rejects.toThrow(/On-Budget/);

    // Partial repayment ৳3,000 directly into Off-Budget Savings
    const repay = await addDebtEntry(outbox, db, {
      contactId: contact.id,
      eventType: 'repayment',
      amountPaisa: 300000,
      date: '2026-12-20',
      walletId: savings.id,
      note: 'Partial payback',
    });
    expect(repay.debtEntry.countsTowardMonthlySavings).toBeNull(); // dynamic global toggle

    // L157 toggle OFF (default)
    let snap = await readSnapshot(db);
    let flow = computeMonthlyCashflowAndSavings(snap, '2026-12');
    const partitioned = partitionContactsByStatus(snap.contacts, snap.debtEntries);
    expect(partitioned.receivables[0]?.outstandingPaisa).toBe(200000); // ৳2,000 left
    expect(flow.closingOnBudgetBalancePaisa).toBe(700000); // ৳12,000 opening - ৳5,000 lent
    expect(flow.totalIncomePaisa).toBe(0);
    expect(flow.onBudgetIncomePaisa).toBe(0);
    expect(flow.onBudgetExpensePaisa).toBe(0);
    expect(flow.totalWealthSavingsPaisa).toBe(5000000); // ৳47,000 + ৳3,000
    expect(flow.savings.netSavingsPaisa).toBe(0); // excluded when L157 OFF
    expect(flow.savings.otherOffBudgetDebtDeltaPaisa).toBe(0);
    expect(flow.conservation.reconciliationDriftPaisa).toBe(0);

    // L157 toggle ON -> dynamically counts ৳3,000 in NetSavings_M
    await updateIncludeDirectRepaymentsInMonthlySavings(outbox, db, true);
    snap = await readSnapshot(db);
    flow = computeMonthlyCashflowAndSavings(snap, '2026-12');
    expect(flow.totalIncomePaisa).toBe(0); // still NOT income!
    expect(flow.savings.netSavingsPaisa).toBe(300000); // NOW included!
    expect(flow.conservation.reconciliationDriftPaisa).toBe(0);
  });

  it('handles old_existing_due with zero wallet impact, symmetric payables (incl. Off-Budget Savings withdrawal), and live Net Worth toggle', async () => {
    const { db, outbox, cash, savings } = await seedWorkspace('old-due-payables');

    // Old existing receivable (৳4,000) -> zero wallet movement
    const { contact: oldFriend, debtEntry: oldEntry } = await createContactWithInitialDebt(
      outbox,
      db,
      {
        name: 'Karim',
        direction: 'receivable',
        eventType: 'old_existing_due',
        amountPaisa: 400000,
        date: '2026-12-01',
        note: 'Pre-app due',
      },
    );
    expect(oldEntry.walletId).toBeNull();
    expect(oldEntry.linkedTransactionId).toBeNull();

    // Edit old_existing_due cleanly (no wallet / linkedTransactionId)
    await updateDebtEntryWithCascade(outbox, db, oldEntry.id, {
      amountPaisa: 450000,
      date: '2026-12-02',
      note: 'Updated pre-app due',
    });

    // Borrow ৳6,000 into Cash (payable new_with_wallet)
    const { contact: lender } = await createContactWithInitialDebt(outbox, db, {
      name: 'Jamal',
      direction: 'payable',
      eventType: 'new_with_wallet',
      amountPaisa: 600000,
      date: '2026-12-05',
      walletId: cash.id,
    });

    // Repay ৳2,000 from Cash -> lowers On-Budget, OnBudgetExpense_M untouched
    await addDebtEntry(outbox, db, {
      contactId: lender.id,
      eventType: 'repayment',
      amountPaisa: 200000,
      date: '2026-12-10',
      walletId: cash.id,
    });

    // Repay ৳1,500 directly from Off-Budget Savings -> counts in WithdrawnThisMonth_M
    await addDebtEntry(outbox, db, {
      contactId: lender.id,
      eventType: 'repayment',
      amountPaisa: 150000,
      date: '2026-12-15',
      walletId: savings.id,
    });

    const snap = await readSnapshot(db);
    const flow = computeMonthlyCashflowAndSavings(snap, '2026-12');
    const nw = computeNetWorth(snap, { kind: 'month', monthKey: '2026-12' });
    const limits = computeSpendingLimitsAndStreaks(snap, '2026-12', {
      todayLocalDate: '2026-12-30',
    });

    expect(flow.totalIncomePaisa).toBe(0);
    expect(flow.onBudgetExpensePaisa).toBe(0);
    expect(limits.currentLimit.onBudgetExpensePaisa).toBe(0);
    expect(flow.savings.withdrawnThisMonthPaisa).toBe(150000);
    expect(flow.totalWealthSavingsPaisa).toBe(4550000); // ৳47,000 - ৳1,500
    expect(flow.closingOnBudgetBalancePaisa).toBe(1600000); // ৳12,000 + ৳6,000 - ৳2,000

    expect(nw.totalReceivablesOutstandingPaisa).toBe(450000);
    expect(nw.totalPayablesOutstandingPaisa).toBe(250000); // ৳6,000 - ৳2,000 - ৳1,500
    expect(nw.netWorthWithDebtPaisa).toBe(nw.baseNetWorthPaisa + 450000 - 250000);
    expect(flow.conservation.reconciliationDriftPaisa).toBe(0);

    // Delete old_existing_due cleanly
    const deletedOld = await softDeleteDebtEntryWithCascade(outbox, db, oldEntry.id);
    expect(deletedOld?.restorableRefs).toEqual([{ table: 'debtEntries', id: oldEntry.id }]);
    const afterDelete = partitionContactsByStatus(
      (await db.contacts.toArray()).filter((c) => c.deletedAt === null),
      (await db.debtEntries.toArray()).filter((d) => d.deletedAt === null),
    );
    expect(afterDelete.settled.map((s) => s.contactId)).toContain(oldFriend.id);
  });

  it('guards over-repayment, blocks unsafe loan deletion & Undo restore, cascades edits/deletes from History, and resumes Settled Archive', async () => {
    const { db, outbox, cash, bkash } = await seedWorkspace('debt-guards-cascade');

    const { contact, debtEntry: loan } = await createContactWithInitialDebt(outbox, db, {
      name: 'রহিম ভাই',
      direction: 'receivable',
      eventType: 'new_with_wallet',
      amountPaisa: 500000,
      date: '2026-12-01',
      walletId: cash.id,
      note: 'Emergency lend',
    });

    // Over-repayment create blocked
    await expect(
      addDebtEntry(outbox, db, {
        contactId: contact.id,
        eventType: 'repayment',
        amountPaisa: 500001,
        date: '2026-12-02',
        walletId: cash.id,
      }),
    ).rejects.toThrow(/exceeds the outstanding balance/);

    // Partial repayment ৳3,000
    const rep1 = await addDebtEntry(outbox, db, {
      contactId: contact.id,
      eventType: 'repayment',
      amountPaisa: 300000,
      date: '2026-12-03',
      walletId: cash.id,
    });

    // Deleting the ৳5,000 loan while ৳3,000 repayment exists is blocked
    await expect(softDeleteDebtEntryWithCascade(outbox, db, loan.id)).rejects.toThrow(
      /recorded repayments/,
    );
    if (loan.linkedTransactionId === null) {
      throw new Error('Expected linkedTransactionId on wallet loan.');
    }
    // Deleting the linked debt_movement transaction from History is ALSO blocked
    await expect(
      softDeleteTransactionWithLinks(outbox, db, loan.linkedTransactionId),
    ).rejects.toThrow(/recorded repayments/);

    // Over-repayment edit blocked (max allowed = ৳2,000 + ৳3,000 = ৳5,000)
    await expect(
      updateDebtEntryWithCascade(outbox, db, rep1.debtEntry.id, { amountPaisa: 550000 }),
    ).rejects.toThrow(/maximum allowed/);

    // Valid cascade edit on repayment: change wallet to bKash & amount to ৳2,500
    await updateDebtEntryWithCascade(outbox, db, rep1.debtEntry.id, {
      amountPaisa: 250000,
      walletId: bkash.id,
      date: '2026-12-04',
      note: 'Sent via bKash',
    });
    const rep1TxId = rep1.debtEntry.linkedTransactionId;
    if (rep1TxId === null) {
      throw new Error('Expected linkedTransactionId on repayment.');
    }
    const linkedTxAfterEdit = await db.transactions.get(rep1TxId);
    expect(linkedTxAfterEdit?.walletId).toBe(bkash.id);
    expect(linkedTxAfterEdit?.totalAmountPaisa).toBe(250000);
    expect(linkedTxAfterEdit?.date).toBe('2026-12-04');
    expect(linkedTxAfterEdit?.note).toBe('Sent via bKash');

    // Delete repayment from History -> cascades to debtEntry, Undo restores BOTH
    const historyUndo = await softDeleteTransactionWithLinks(outbox, db, rep1TxId);
    if (historyUndo === null) {
      throw new Error('Expected Undo payload from deleting repayment.');
    }
    expect((await db.debtEntries.get(rep1.debtEntry.id))?.deletedAt).not.toBeNull();
    expect((await db.transactions.get(rep1TxId))?.deletedAt).not.toBeNull();

    // Undo restore race guard: record a NEW ৳3,000 repayment while first repayment is deleted
    const rep2 = await addDebtEntry(outbox, db, {
      contactId: contact.id,
      eventType: 'repayment',
      amountPaisa: 300000,
      date: '2026-12-05',
      walletId: cash.id,
    });
    // Attempting Undo restore of old ৳2,500 repayment would leave -৳500 -> MUST BLOCK!
    await expect(restoreDeletedTransaction(outbox, db, historyUndo)).rejects.toThrow(
      /Cannot restore this repayment/,
    );

    // Delete rep2 cleanly, now Undo restore of rep1 succeeds via restoreDeletedDebtEntry
    const rep2Undo = await softDeleteDebtEntryWithCascade(outbox, db, rep2.debtEntry.id);
    expect(rep2Undo).not.toBeNull();
    await restoreDeletedDebtEntry(outbox, db, historyUndo);
    expect((await db.debtEntries.get(rep1.debtEntry.id))?.deletedAt).toBeNull();
    expect((await db.transactions.get(rep1TxId))?.deletedAt).toBeNull();

    // Pay off remaining ৳2,500 -> auto-moves to Settled Archive
    await addDebtEntry(outbox, db, {
      contactId: contact.id,
      eventType: 'repayment',
      amountPaisa: 250000,
      date: '2026-12-06',
      walletId: cash.id,
    });
    let snap = await readSnapshot(db);
    let partitioned = partitionContactsByStatus(snap.contacts, snap.debtEntries);
    expect(partitioned.receivables).toHaveLength(0);
    expect(partitioned.settled).toHaveLength(1);

    // Update contact name & resume with new lending
    await updateContact(outbox, db, contact.id, { note: 'Trusted friend' });
    await addDebtEntry(outbox, db, {
      contactId: contact.id,
      eventType: 'new_with_wallet',
      amountPaisa: 100000,
      date: '2026-12-07',
      walletId: cash.id,
    });
    snap = await readSnapshot(db);
    partitioned = partitionContactsByStatus(snap.contacts, snap.debtEntries);
    expect(partitioned.receivables).toHaveLength(1);
    expect(partitioned.receivables[0]?.outstandingPaisa).toBe(100000);
    expect(partitioned.settled).toHaveLength(0);
  });

  it('finds Bengali contact names and tuition student names in Phase 6 History search', async () => {
    const { db, outbox, cash, tuitionCat } = await seedWorkspace('history-search-p7');

    await createContactWithInitialDebt(outbox, db, {
      name: 'রহিম ভাই',
      direction: 'receivable',
      eventType: 'new_with_wallet',
      amountPaisa: 150000,
      date: '2026-12-10',
      walletId: cash.id,
      note: 'Books loan',
    });

    const student = await createTuitionStudent(outbox, db, {
      name: 'তানভীর',
      monthlyFeePaisa: 400000,
      expectedSalaryDay: 12,
      defaultWalletId: cash.id,
    });

    await createIncomeTransaction(outbox, db, {
      walletId: cash.id,
      totalAmountPaisa: 400000,
      date: '2026-12-12',
      subCategoryId: tuitionCat.id,
      tuitionStudentId: student.id,
      note: 'Monthly fee',
    });

    const snap = await readSnapshot(db);
    const index = buildHistorySearchIndex(snap);

    const contactSearch = filterAndGroupTransactions(
      index,
      { ...createDefaultHistoryFilters(), query: 'রহিম' },
      '2026-12',
      '2026-12-30',
    );
    expect(contactSearch.summary.receiptCount).toBe(1);
    expect(contactSearch.groups[0]?.items[0]?.contact?.name).toBe('রহিম ভাই');

    const studentSearch = filterAndGroupTransactions(
      index,
      { ...createDefaultHistoryFilters(), query: 'তানভীর' },
      '2026-12',
      '2026-12-30',
    );
    expect(studentSearch.summary.receiptCount).toBe(1);
    expect(studentSearch.groups[0]?.items[0]?.student?.name).toBe('তানভীর');
  });
});

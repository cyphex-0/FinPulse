import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeSafeToSpend } from '../../src/shared/accounting/recurring-and-safe-to-spend';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db';
import { loadAccountingSnapshotFromDb } from '../../src/client/features/goals/goals-service';
import {
  buildStarterOnboardingDraft,
  completeOnboarding,
} from '../../src/client/features/onboarding/onboarding-service';
import {
  buildMonthScheduleItems,
  buildUpcomingBillItems,
  createRecurringRule,
  markOccurrencePaid,
  materializeRecurringOccurrences,
  registerRecurringLifecycleHooks,
  setRecurringRulePaused,
  skipOccurrenceCycle,
  softDeleteRecurringRule,
  undoAutoDeductOccurrences,
  unskipOccurrenceCycle,
  updateRecurringRule,
} from '../../src/client/features/recurring/recurring-service';
import {
  restoreDeletedTransaction,
  softDeleteTransactionWithLinks,
  updateTransaction,
} from '../../src/client/features/transactions/transaction-service';
import { createSyncOutbox, type SyncOutbox } from '../../src/client/sync/outbox';

const openDbs: FinPulseDatabase[] = [];
const cleanups: Array<() => void> = [];

function makeTestEnv(name: string, nowIso = '2026-12-30T06:00:00.000Z') {
  const db = createFinPulseDb(name, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  openDbs.push(db);
  let clock = new Date(nowIso);
  const outbox = createSyncOutbox(db, {
    getDeviceId: () => Promise.resolve('dev-test-1'),
    now: () => clock,
  });
  return {
    db,
    outbox,
    setClock: (iso: string) => {
      clock = new Date(iso);
      vi.setSystemTime(clock);
    },
  };
}

async function seedWorkspace(outbox: SyncOutbox, db: FinPulseDatabase, monthKey = '2026-12') {
  const draft = buildStarterOnboardingDraft({
    currentMonthKey: monthKey,
    deviceId: 'dev-test-1',
    nowIso: new Date().toISOString(),
  });
  await completeOnboarding(outbox, db, {
    currentMonthKey: monthKey,
    wallets: draft.wallets,
    categories: draft.categories,
  });
  const wallets = await db.wallets.toArray();
  const categories = await db.categories.toArray();
  const cashWallet = wallets.find((w) => w.isOnBudget && w.isDefault);
  const bkashWallet = wallets.find((w) => w.isOnBudget && !w.isDefault);
  const savingsWallet = wallets.find((w) => !w.isOnBudget);
  const foodSub = categories.find((c) => c.parentId !== null && c.name === 'Food');
  if (!cashWallet || !bkashWallet || !savingsWallet || !foodSub) {
    throw new Error('Starter workspace missing expected entities.');
  }
  return { cashWallet, bkashWallet, savingsWallet, foodSub };
}

const loadSnapshot = loadAccountingSnapshotFromDb;

describe('recurring-service (Module 12)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-30T06:00:00.000Z')); // 2026-12-30 12:00 Asia/Dhaka
  });

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
    vi.useRealTimers();
  });

  it('materializes reserve_manual rules, clamps Feb 28/29, allows variable Mark Paid, and skips single cycles without deleting rule', async () => {
    const { db, outbox, setClock } = makeTestEnv('rec-manual-1', '2027-02-01T06:00:00.000Z');
    setClock('2027-02-01T06:00:00.000Z');
    const { cashWallet, foodSub } = await seedWorkspace(outbox, db, '2027-02');

    // Due day 31 clamps to 2027-02-28 (non-leap) and 2028-02-29 (leap year).
    const rule = await createRecurringRule(outbox, db, {
      title: 'Electricity Bill',
      amountPaisa: 120000, // ৳1,200 estimated
      subCategoryId: foodSub.id,
      defaultWalletId: cashWallet.id,
      frequency: 'monthly',
      dueDay: 31,
      anchorDate: '2027-01-31',
      mode: 'reserve_manual',
    });

    // Automatic run starts at max(anchorMonth 2027-01, createdMonth 2027-02) => 2027-02 ONLY.
    const mat1 = await materializeRecurringOccurrences(outbox, db, {
      todayLocalDate: '2027-02-01',
      timeZone: 'Asia/Dhaka',
      viewMonthKey: '2027-02',
    });
    expect(mat1.createdPendingCount).toBe(1);
    expect(mat1.autoDeducted).toHaveLength(0);

    const occs = await db.recurringOccurrences.toArray();
    expect(occs).toHaveLength(1);
    expect(occs[0]?.cycleKey).toBe('2027-02');
    expect(occs[0]?.scheduledDate).toBe('2027-02-28');
    expect(occs[0]?.status).toBe('pending');

    // Leap year check: viewing 2028-02 clamps dueDay 31 to 2028-02-29.
    await materializeRecurringOccurrences(outbox, db, {
      todayLocalDate: '2027-02-01',
      timeZone: 'Asia/Dhaka',
      viewMonthKey: '2028-02',
    });
    const leapOcc = await db.recurringOccurrences
      .where('[ruleId+cycleKey]')
      .equals([rule.id, '2028-02'])
      .first();
    expect(leapOcc?.scheduledDate).toBe('2028-02-29');

    // Variable amount Mark Paid (৳1,450 instead of ৳1,200) links 1 expense tx and clears reserve.
    const paid = await markOccurrencePaid(outbox, db, {
      ruleId: rule.id,
      cycleKey: '2027-02',
      scheduledDate: '2027-02-28',
      amountPaisa: 145000,
      walletId: cashWallet.id,
      date: '2027-02-20',
      note: 'Feb meter reading',
    });
    expect(paid.occurrence.status).toBe('paid');
    expect(paid.occurrence.actualAmountPaisa).toBe(145000);
    expect(paid.transaction.totalAmountPaisa).toBe(145000);
    expect(paid.transaction.date).toBe('2027-02-20');
    expect(paid.transaction.recurringRuleId).toBe(rule.id);
    expect(paid.transaction.recurringCycleKey).toBe('2027-02');

    // Skip single cycle on 2028-02 removes reserve without deleting the rule.
    await skipOccurrenceCycle(outbox, db, {
      ruleId: rule.id,
      cycleKey: '2028-02',
      scheduledDate: '2028-02-29',
    });
    const snapLeap = await loadSnapshot(db);
    const stsLeap = computeSafeToSpend(snapLeap, '2028-02');
    expect(stsLeap.unpaidReservedFixedBillsPaisa).toBe(0);
    expect((await db.recurringRules.get(rule.id))?.deletedAt).toBeNull();

    // Unskip restores pending reserve.
    if (!leapOcc) throw new Error('Expected leapOcc');
    await unskipOccurrenceCycle(outbox, db, leapOcc.id);
    const stsAfterUnskip = computeSafeToSpend(await loadSnapshot(db), '2028-02');
    expect(stsAfterUnskip.unpaidReservedFixedBillsPaisa).toBe(120000);
  });

  it('does NOT pre-insert pending occurrences for future auto_deduct dates, backfills strictly on dueDate, and Undo skips without double-write', async () => {
    const { db, outbox, setClock } = makeTestEnv('rec-auto-1', '2026-12-03T06:00:00.000Z');
    setClock('2026-12-03T06:00:00.000Z');
    const { cashWallet, foodSub } = await seedWorkspace(outbox, db, '2026-12');
    cleanups.push(registerRecurringLifecycleHooks(db, outbox));

    // Rule due on the 10th (future relative to 2026-12-03).
    const rule = await createRecurringRule(outbox, db, {
      title: 'Wi-Fi',
      amountPaisa: 80000, // ৳800
      subCategoryId: foodSub.id,
      defaultWalletId: cashWallet.id,
      frequency: 'monthly',
      dueDay: 10,
      anchorDate: '2026-01-10', // earlier anchor must NOT backfill Jan–Nov
      mode: 'auto_deduct',
    });

    const beforeDue = await materializeRecurringOccurrences(outbox, db, {
      todayLocalDate: '2026-12-03',
      timeZone: 'Asia/Dhaka',
      viewMonthKey: '2026-12',
    });
    expect(beforeDue.autoDeducted).toHaveLength(0);
    // Crucial dual-device guard: zero pre-inserted pending occurrence rows for future auto_deduct!
    expect(await db.recurringOccurrences.toArray()).toHaveLength(0);
    // Phase 3 SafeToSpend still reserves virtually from Day 1.
    const stsBefore = computeSafeToSpend(await loadSnapshot(db), '2026-12');
    expect(stsBefore.unpaidReservedFixedBillsPaisa).toBe(80000);

    // Advance past due date to Dec 15 (offline catch-up) => backfills dated strictly 2026-12-10!
    setClock('2026-12-15T06:00:00.000Z');
    const onCatchup = await materializeRecurringOccurrences(outbox, db, {
      todayLocalDate: '2026-12-15',
      timeZone: 'Asia/Dhaka',
      viewMonthKey: '2026-12',
    });
    expect(onCatchup.autoDeducted).toHaveLength(1);
    const tx = onCatchup.autoDeducted[0]?.transaction;
    expect(tx?.date).toBe('2026-12-10');
    expect(tx?.totalAmountPaisa).toBe(80000);
    expect(tx?.recurringRuleId).toBe(rule.id);
    expect(tx?.recurringCycleKey).toBe('2026-12');

    // Re-running materialization creates zero duplicates.
    const secondRun = await materializeRecurringOccurrences(outbox, db, {
      todayLocalDate: '2026-12-15',
      timeZone: 'Asia/Dhaka',
      viewMonthKey: '2026-12',
    });
    expect(secondRun.autoDeducted).toHaveLength(0);
    expect(await db.transactions.where('recurringRuleId').equals(rule.id).count()).toBe(1);

    // Undo & Skip Cycle atomically soft-deletes tx AND marks occurrence skipped.
    const occId = onCatchup.autoDeducted[0]?.occurrence.id;
    if (!occId) throw new Error('Expected occId');
    await undoAutoDeductOccurrences(outbox, db, [occId]);
    const txAfterUndo = tx ? await db.transactions.get(tx.id) : undefined;
    const occAfterUndo = await db.recurringOccurrences.get(occId);
    expect(txAfterUndo?.deletedAt).not.toBeNull();
    expect(occAfterUndo?.status).toBe('skipped');
    expect(occAfterUndo?.linkedTransactionId).toBeNull();
    expect(occAfterUndo?.actualAmountPaisa).toBeNull();

    // Next materialization must NOT re-charge the skipped cycle.
    const afterUndoRun = await materializeRecurringOccurrences(outbox, db, {
      todayLocalDate: '2026-12-15',
      timeZone: 'Asia/Dhaka',
      viewMonthKey: '2026-12',
    });
    expect(afterUndoRun.autoDeducted).toHaveLength(0);

    // Re-paying later revives the soft-deleted tombstone row in place (no ConstraintError!).
    const repaid = await markOccurrencePaid(outbox, db, {
      ruleId: rule.id,
      cycleKey: '2026-12',
      scheduledDate: '2026-12-10',
      amountPaisa: 85000,
      walletId: cashWallet.id,
      date: '2026-12-15',
    });
    expect(repaid.transaction.id).toBe(tx?.id);
    expect(repaid.transaction.deletedAt).toBeNull();
    expect(repaid.transaction.totalAmountPaisa).toBe(85000);
    expect(repaid.occurrence.status).toBe('paid');
  });

  it('handles lifecycle hooks for reserve_manual vs auto_deduct edits, deletes, and Undo restores', async () => {
    const { db, outbox, setClock } = makeTestEnv('rec-hooks-1', '2026-12-15T06:00:00.000Z');
    setClock('2026-12-15T06:00:00.000Z');
    const { cashWallet, foodSub } = await seedWorkspace(outbox, db, '2026-12');
    cleanups.push(registerRecurringLifecycleHooks(db, outbox));

    const manualRule = await createRecurringRule(outbox, db, {
      title: 'Mess Rent',
      amountPaisa: 500000,
      subCategoryId: foodSub.id,
      defaultWalletId: cashWallet.id,
      frequency: 'monthly',
      dueDay: 5,
      anchorDate: '2026-12-05',
      mode: 'reserve_manual',
    });
    const paidManual = await markOccurrencePaid(outbox, db, {
      ruleId: manualRule.id,
      cycleKey: '2026-12',
      scheduledDate: '2026-12-05',
      amountPaisa: 500000,
      walletId: cashWallet.id,
      date: '2026-12-05',
    });

    // Editing linked tx amount syncs occurrence actualAmountPaisa.
    await updateTransaction(outbox, db, {
      id: paidManual.transaction.id,
      walletId: cashWallet.id,
      totalAmountPaisa: 520000,
      date: '2026-12-06',
      subCategoryId: foodSub.id,
    });
    expect((await db.recurringOccurrences.get(paidManual.occurrence.id))?.actualAmountPaisa).toBe(
      520000,
    );

    // Deleting a reserve_manual expense reverts occurrence to 'pending'.
    const delPayload = await softDeleteTransactionWithLinks(outbox, db, paidManual.transaction.id);
    const occAfterDel = await db.recurringOccurrences.get(paidManual.occurrence.id);
    expect(occAfterDel?.status).toBe('pending');
    expect(occAfterDel?.linkedTransactionId).toBeNull();
    expect(occAfterDel?.actualAmountPaisa).toBeNull();

    // Restoring via Undo Toast sets occurrence back to 'paid'.
    if (!delPayload) throw new Error('Expected delPayload');
    await restoreDeletedTransaction(outbox, db, delPayload);
    const occAfterRestore = await db.recurringOccurrences.get(paidManual.occurrence.id);
    expect(occAfterRestore?.status).toBe('paid');
    expect(occAfterRestore?.linkedTransactionId).toBe(paidManual.transaction.id);
    expect(occAfterRestore?.actualAmountPaisa).toBe(520000);

    // Deleting an auto_deduct expense marks occurrence 'skipped'.
    const autoRule = await createRecurringRule(outbox, db, {
      title: 'Mobile Pack',
      amountPaisa: 30000,
      subCategoryId: foodSub.id,
      defaultWalletId: cashWallet.id,
      frequency: 'monthly',
      dueDay: 10,
      anchorDate: '2026-12-10',
      mode: 'auto_deduct',
    });
    const mat = await materializeRecurringOccurrences(outbox, db, {
      todayLocalDate: '2026-12-15',
      timeZone: 'Asia/Dhaka',
      ruleId: autoRule.id,
    });
    const autoTxId = mat.autoDeducted[0]?.transaction.id;
    const autoOccId = mat.autoDeducted[0]?.occurrence.id;
    if (!autoTxId || !autoOccId) throw new Error('Expected auto-deducted entry');
    await softDeleteTransactionWithLinks(outbox, db, autoTxId);
    expect((await db.recurringOccurrences.get(autoOccId))?.status).toBe('skipped');
  });

  it('supports weekly 4-5x occurrences, quarterly single-month reserve, pause/delete, and buildUpcomingBillItems (including virtual auto_deduct)', async () => {
    const { db, outbox, setClock } = makeTestEnv('rec-freq-1', '2026-12-01T06:00:00.000Z');
    setClock('2026-12-01T06:00:00.000Z');
    const { cashWallet, foodSub } = await seedWorkspace(outbox, db, '2026-12');

    // Weekly starting Tuesday 2026-12-01 => 5 Tuesdays in Dec 2026 (1, 8, 15, 22, 29).
    const weekly = await createRecurringRule(outbox, db, {
      title: 'Laundry',
      amountPaisa: 10000,
      subCategoryId: foodSub.id,
      defaultWalletId: cashWallet.id,
      frequency: 'weekly',
      dueDay: 1,
      anchorDate: '2026-12-01',
      mode: 'reserve_manual',
    });

    // Quarterly anchored 2026-12-03 => reserves in 2026-12 & 2027-03, NOT in 2027-01.
    const quarterly = await createRecurringRule(outbox, db, {
      title: 'Water Tank Fee',
      amountPaisa: 50000,
      subCategoryId: foodSub.id,
      defaultWalletId: cashWallet.id,
      frequency: 'quarterly',
      dueDay: 3,
      anchorDate: '2026-12-03',
      mode: 'auto_deduct',
    });

    await materializeRecurringOccurrences(outbox, db, {
      todayLocalDate: '2026-12-01',
      timeZone: 'Asia/Dhaka',
      viewMonthKey: '2026-12',
    });
    const weeklyOccs = await db.recurringOccurrences.where('ruleId').equals(weekly.id).toArray();
    expect(weeklyOccs).toHaveLength(5);

    const snapDec = await loadSnapshot(db);
    expect(computeSafeToSpend(snapDec, '2026-12').unpaidReservedFixedBillsPaisa).toBe(100000);
    expect(computeSafeToSpend(snapDec, '2027-01').unpaidReservedFixedBillsPaisa).toBe(40000); // 4 Tuesdays in Jan 2027, NO quarterly
    expect(computeSafeToSpend(snapDec, '2027-03').unpaidReservedFixedBillsPaisa).toBe(100000); // 5 Tuesdays + quarterly ৳500

    // Virtual future auto_deduct due in 2 days (2026-12-03 vs today 2026-12-01) shows in upcoming strip!
    const upcoming = buildUpcomingBillItems(snapDec, '2026-12-01', 3);
    expect(upcoming.map((b) => b.ruleId)).toEqual([weekly.id, quarterly.id]);
    expect(upcoming[1]?.daysUntilDue).toBe(2);
    expect(upcoming[1]?.isVirtual).toBe(true);

    // Pausing and updating rule works cleanly.
    await setRecurringRulePaused(outbox, db, quarterly.id, true);
    expect(
      computeSafeToSpend(await loadSnapshot(db), '2026-12').unpaidReservedFixedBillsPaisa,
    ).toBe(50000);
    await updateRecurringRule(outbox, db, weekly.id, { amountPaisa: 15000 });
    expect((await db.recurringRules.get(weekly.id))?.amountPaisa).toBe(15000);

    await softDeleteRecurringRule(outbox, db, quarterly.id);
    expect((await db.recurringRules.get(quarterly.id))?.deletedAt).not.toBeNull();
  });

  it('promotes existing pending occurrences when switching reserve_manual -> auto_deduct or unskipping past-due auto_deduct, and keeps paused paid rows in schedule', async () => {
    const { db, outbox, setClock } = makeTestEnv('rec-promote-1', '2026-12-01T06:00:00.000Z');
    setClock('2026-12-01T06:00:00.000Z');
    const { cashWallet, foodSub } = await seedWorkspace(outbox, db, '2026-12');

    // Create as reserve_manual (inserts a pending occurrence for 2026-12-05).
    const rule = await createRecurringRule(outbox, db, {
      title: 'Gym',
      amountPaisa: 150000,
      subCategoryId: foodSub.id,
      defaultWalletId: cashWallet.id,
      frequency: 'monthly',
      dueDay: 5,
      anchorDate: '2026-12-05',
      mode: 'reserve_manual',
    });
    await materializeRecurringOccurrences(outbox, db, {
      todayLocalDate: '2026-12-01',
      timeZone: 'Asia/Dhaka',
      viewMonthKey: '2026-12',
    });
    const pendingOcc = await db.recurringOccurrences
      .where('[ruleId+cycleKey]')
      .equals([rule.id, '2026-12'])
      .first();
    expect(pendingOcc?.status).toBe('pending');

    // Switch rule to auto_deduct and advance past due date (Dec 10) => promotes pending row!
    await updateRecurringRule(outbox, db, rule.id, { mode: 'auto_deduct' });
    setClock('2026-12-10T06:00:00.000Z');
    const promoted = await materializeRecurringOccurrences(outbox, db, {
      todayLocalDate: '2026-12-10',
      timeZone: 'Asia/Dhaka',
      ruleId: rule.id,
    });
    expect(promoted.autoDeducted).toHaveLength(1);
    expect(promoted.autoDeducted[0]?.occurrence.id).toBe(pendingOcc?.id);
    expect(promoted.autoDeducted[0]?.transaction.date).toBe('2026-12-05');

    if (!pendingOcc) throw new Error('Expected pendingOcc');
    // Undo & Skip, then unskip and re-materialize => re-deducts by reviving tombstone tx!
    await undoAutoDeductOccurrences(outbox, db, [pendingOcc.id]);
    await unskipOccurrenceCycle(outbox, db, pendingOcc.id);
    const rePromoted = await materializeRecurringOccurrences(outbox, db, {
      todayLocalDate: '2026-12-10',
      timeZone: 'Asia/Dhaka',
      ruleId: rule.id,
    });
    expect(rePromoted.autoDeducted).toHaveLength(1);
    expect(rePromoted.autoDeducted[0]?.transaction.id).toBe(
      promoted.autoDeducted[0]?.transaction.id,
    );
    expect(rePromoted.autoDeducted[0]?.transaction.deletedAt).toBeNull();

    // Pausing the rule still preserves the paid historical row in buildMonthScheduleItems.
    await setRecurringRulePaused(outbox, db, rule.id, true);
    const schedule = buildMonthScheduleItems(
      await db.recurringRules.toArray(),
      await db.recurringOccurrences.toArray(),
      '2026-12',
    );
    expect(schedule).toHaveLength(1);
    expect(schedule[0]?.status).toBe('paid');
    expect(schedule[0]?.isPausedRule).toBe(true);
  });
});

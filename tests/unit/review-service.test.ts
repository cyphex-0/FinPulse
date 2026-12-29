import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { computeMonthlyCashflowAndSavings } from '../../src/shared/accounting/ledger-and-balances';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db';
import {
  loadAccountingSnapshotFromDb,
  upsertMonthlyGoal,
} from '../../src/client/features/goals/goals-service';
import {
  buildStarterOnboardingDraft,
  completeOnboarding,
} from '../../src/client/features/onboarding/onboarding-service';
import {
  createRecurringRule,
  materializeRecurringOccurrences,
} from '../../src/client/features/recurring/recurring-service';
import {
  buildReviewRitualState,
  completeReviewRitualForMonth,
  dismissReviewRitualForMonth,
  shouldShowReviewRitualCard,
  sweepLeftoverToSavings,
} from '../../src/client/features/review/review-service';
import { createExpenseTransaction } from '../../src/client/features/transactions/transaction-service';
import { createTuitionStudent } from '../../src/client/features/tuition/tuition-service';
import { createSyncOutbox, type SyncOutbox } from '../../src/client/sync/outbox';

const openDbs: FinPulseDatabase[] = [];

function makeTestEnv(name: string) {
  const db = createFinPulseDb(name, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  openDbs.push(db);
  let clock = new Date('2026-01-01T06:00:00.000Z');
  const outbox = createSyncOutbox(db, {
    getDeviceId: () => Promise.resolve('dev-rev-1'),
    now: () => clock,
  });
  return {
    db,
    outbox,
    setClock: (iso: string) => {
      clock = new Date(iso);
    },
  };
}

async function seedReviewScenario(outbox: SyncOutbox, db: FinPulseDatabase) {
  const draft = buildStarterOnboardingDraft({
    currentMonthKey: '2026-01',
    deviceId: 'dev-rev-1',
    nowIso: '2026-01-01T06:00:00.000Z',
  });
  await completeOnboarding(outbox, db, {
    currentMonthKey: '2026-01',
    wallets: draft.wallets.map(
      (w) =>
        w.isOnBudget && w.isDefault
          ? { ...w, openingBalancePaisa: 100000 } // Cash ৳1,000
          : w.isOnBudget
            ? { ...w, openingBalancePaisa: 50000 } // bKash ৳500
            : { ...w, openingBalancePaisa: 200000 }, // Savings ৳2,000
    ),
    categories: draft.categories,
    monthlyGoal: {
      baseSpendingLimitPaisa: 50000, // ৳500
      savingsTargetPaisa: 0,
    },
  });
  const wallets = await db.wallets.toArray();
  const categories = await db.categories.toArray();
  const cashWallet = wallets.find((w) => w.isOnBudget && w.isDefault);
  const bkashWallet = wallets.find((w) => w.isOnBudget && !w.isDefault);
  const savingsWallet = wallets.find((w) => !w.isOnBudget);
  const foodSub = categories.find((c) => c.parentId !== null && c.name === 'Food');
  if (!cashWallet || !bkashWallet || !savingsWallet || !foodSub) throw new Error('Seed incomplete');
  return { cashWallet, bkashWallet, savingsWallet, foodSub };
}

const loadSnapshot = loadAccountingSnapshotFromDb;

describe('review-service (Module 8)', () => {
  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it('builds 3-step ritual state, sweeps leftover on todayLocalDate without mutating closed prior month, and persists dismiss/complete', async () => {
    const { db, outbox, setClock } = makeTestEnv('rev-1');
    const { cashWallet, bkashWallet, savingsWallet, foodSub } = await seedReviewScenario(
      outbox,
      db,
    );

    // Jan spend ৳600 from Cash (leaves Cash ৳400, bKash ৳500 => total rollover ৳900, overspent ৳100).
    await createExpenseTransaction(outbox, db, {
      walletId: cashWallet.id,
      subCategoryId: foodSub.id,
      totalAmountPaisa: 60000,
      date: '2026-01-12',
    });

    // Unpaid Jan reserve_manual bill + pending Jan student tuition.
    await createRecurringRule(outbox, db, {
      title: 'Gas Bill',
      amountPaisa: 108000,
      subCategoryId: foodSub.id,
      defaultWalletId: cashWallet.id,
      frequency: 'monthly',
      dueDay: 25,
      anchorDate: '2026-01-25',
      mode: 'reserve_manual',
    });
    await materializeRecurringOccurrences(outbox, db, {
      todayLocalDate: '2026-01-26',
      timeZone: 'Asia/Dhaka',
      viewMonthKey: '2026-01',
    });
    await createTuitionStudent(outbox, db, {
      name: 'Rafiq',
      monthlyFeePaisa: 500000,
      expectedSalaryDay: 28,
      defaultWalletId: cashWallet.id,
    });

    // Enter February 1st.
    setClock('2026-02-01T06:00:00.000Z');
    await upsertMonthlyGoal(outbox, db, '2026-02', { baseSpendingLimitPaisa: 50000 });

    const snapBefore = await loadSnapshot(db);
    const state = buildReviewRitualState(snapBefore, '2026-02', '2026-02-01');
    expect(state.prevMonthKey).toBe('2026-01');
    expect(state.totalRolloverPaisa).toBe(90000);
    expect(
      state.leftoverOnBudgetWallets.find((w) => w.walletId === cashWallet.id)?.balancePaisa,
    ).toBe(40000);
    expect(
      state.leftoverOnBudgetWallets.find((w) => w.walletId === bkashWallet.id)?.balancePaisa,
    ).toBe(50000);
    expect(state.needsNeutralization).toBe(true);
    expect(state.unpaidPriorBills).toHaveLength(1);
    expect(state.unpaidPriorBills[0]?.title).toBe('Gas Bill');
    expect(state.pendingPriorTuitions).toHaveLength(1);
    expect(state.pendingPriorTuitions[0]?.name).toBe('Rafiq');

    // Sweep ৳400 leftover from Cash -> Savings strictly dated todayLocalDate (2026-02-01).
    const sweepRes = await sweepLeftoverToSavings(outbox, db, {
      sourceWalletId: cashWallet.id,
      targetWalletId: savingsWallet.id,
      amountPaisa: 40000,
      date: '2026-02-01',
      note: 'Jan leftover sweep',
    });
    expect(sweepRes.transfer.date).toBe('2026-02-01');
    expect(sweepRes.transfer.kind).toBe('transfer');

    const snapAfterSweep = await loadSnapshot(db);
    const janFlow = computeMonthlyCashflowAndSavings(snapAfterSweep, '2026-01');
    const febFlow = computeMonthlyCashflowAndSavings(snapAfterSweep, '2026-02');
    // Closed Jan must stay untouched (৳900 closing, ৳0 monthly savings)!
    expect(janFlow.closingOnBudgetBalancePaisa).toBe(90000);
    expect(janFlow.savings.netSavingsPaisa).toBe(0);
    // Feb gets ৳400 monthly savings without inflating Income!
    expect(febFlow.savings.netSavingsPaisa).toBe(40000);
    expect(febFlow.totalIncomePaisa).toBe(0);
    expect(febFlow.closingOnBudgetBalancePaisa).toBe(50000);

    // Dismiss & Complete visibility rules (including first-month Onboarding suppression).
    expect(
      shouldShowReviewRitualCard({
        currentMonthKey: '2026-01',
        viewedMonthKey: '2026-01',
        hasWallets: true,
        earliestMonthKey: '2026-01',
        goal: null,
        dismissedReviewMonths: [],
      }),
    ).toBe(false);
    expect(
      shouldShowReviewRitualCard({
        currentMonthKey: '2026-02',
        viewedMonthKey: '2026-02',
        hasWallets: true,
        earliestMonthKey: '2026-01',
        goal: null,
        dismissedReviewMonths: [],
      }),
    ).toBe(true);
    expect(
      shouldShowReviewRitualCard({
        currentMonthKey: '2026-02',
        viewedMonthKey: '2026-01', // viewing past month hides auto card
        hasWallets: true,
        goal: null,
        dismissedReviewMonths: [],
      }),
    ).toBe(false);

    const prefsAfterDismiss = await dismissReviewRitualForMonth(outbox, db, '2026-02');
    expect(prefsAfterDismiss.dismissedReviewMonths).toContain('2026-02');
    expect(
      shouldShowReviewRitualCard({
        currentMonthKey: '2026-02',
        viewedMonthKey: '2026-02',
        hasWallets: true,
        goal: null,
        dismissedReviewMonths: prefsAfterDismiss.dismissedReviewMonths,
      }),
    ).toBe(false);

    const goalAfterComplete = await completeReviewRitualForMonth(outbox, db, '2026-02');
    expect(goalAfterComplete.reviewCompletedAt).not.toBeNull();
    // Must preserve base spending limit set earlier!
    expect(goalAfterComplete.baseSpendingLimitPaisa).toBe(50000);
  });
});

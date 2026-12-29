import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db/index.ts';
import {
  buildStarterOnboardingDraft,
  completeOnboarding,
  evaluateOnboardingGate,
} from '../../src/client/features/onboarding/onboarding-service.ts';
import { createSyncOutbox } from '../../src/client/sync/outbox.ts';
import { computeFullAccountingState } from '../../src/shared/accounting/index.ts';
import { APP_PREFERENCES_SINGLETON_ID } from '../../src/shared/constants.ts';

const openDbs: FinPulseDatabase[] = [];
const FIXED_NOW = '2026-12-29T18:00:00.000Z';

function makeHarness(name: string) {
  let idCounter = 0;
  const db = createFinPulseDb(name, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  openDbs.push(db);
  const outbox = createSyncOutbox(db, {
    getDeviceId: () => Promise.resolve('dev-onboard-1'),
    now: () => new Date(FIXED_NOW),
    idTokenFactory: () => {
      idCounter += 1;
      return `tok-${String(idCounter)}`;
    },
  });
  return { db, outbox };
}

afterEach(async () => {
  await Promise.all(openDbs.splice(0).map((db) => db.delete()));
});

describe('onboarding-service', () => {
  it('strictly gates onboarding behind Phase 4 bootstrap completion (never races fresh-device restore)', () => {
    // Bootstrap not finished yet, even with 0 wallets -> MUST wait.
    expect(
      evaluateOnboardingGate({
        bootstrapCompleted: false,
        isBootstrapping: false,
        walletsLoaded: true,
        nonDeletedWalletCount: 0,
        dismissedInSession: false,
      }),
    ).toBe('waiting_for_bootstrap');

    // Currently bootstrapping -> MUST wait.
    expect(
      evaluateOnboardingGate({
        bootstrapCompleted: false,
        isBootstrapping: true,
        walletsLoaded: true,
        nonDeletedWalletCount: 0,
        dismissedInSession: false,
      }),
    ).toBe('waiting_for_bootstrap');

    // Dexie wallet query hasn't resolved yet -> wait.
    expect(
      evaluateOnboardingGate({
        bootstrapCompleted: true,
        isBootstrapping: false,
        walletsLoaded: false,
        nonDeletedWalletCount: 0,
        dismissedInSession: false,
      }),
    ).toBe('waiting_for_bootstrap');

    // Cloud bootstrap restored wallets -> MUST skip onboarding.
    expect(
      evaluateOnboardingGate({
        bootstrapCompleted: true,
        isBootstrapping: false,
        walletsLoaded: true,
        nonDeletedWalletCount: 3,
        dismissedInSession: false,
      }),
    ).toBe('hidden');

    // User skipped onboarding -> hidden.
    expect(
      evaluateOnboardingGate({
        bootstrapCompleted: true,
        isBootstrapping: false,
        walletsLoaded: true,
        nonDeletedWalletCount: 0,
        dismissedInSession: true,
      }),
    ).toBe('hidden');

    // Bootstrap completed, confirmed 0 non-deleted wallets, not dismissed -> show wizard!
    expect(
      evaluateOnboardingGate({
        bootstrapCompleted: true,
        isBootstrapping: false,
        walletsLoaded: true,
        nonDeletedWalletCount: 0,
        dismissedInSession: false,
      }),
    ).toBe('show_wizard');
  });

  it('completes Journey 1 atomically with exact Phase 3 Month 1 figures and increments outbox', async () => {
    const { db, outbox } = makeHarness('onboard-journey-1');
    const draft = buildStarterOnboardingDraft({
      currentMonthKey: '2026-12',
      deviceId: 'dev-onboard-1',
      nowIso: FIXED_NOW,
    });

    // Starter wallets default to currentMonthKey-01 and Bengali মানিব্যাগ.
    expect(draft.wallets.map((w) => w.name)).toEqual(['মানিব্যাগ', 'bKash', 'Savings Wallet']);
    expect(draft.wallets.every((w) => w.openingEffectiveDate === '2026-12-01')).toBe(true);

    // Journey 1 values: ৳300 Cash + ৳200 bKash + ৳47,000 Savings Wallet
    const cashWallet = draft.wallets[0];
    const bkashWallet = draft.wallets[1];
    const savingsWallet = draft.wallets[2];
    if (!cashWallet || !bkashWallet || !savingsWallet) {
      throw new Error('Expected 3 starter wallets.');
    }

    const result = await completeOnboarding(outbox, db, {
      currentMonthKey: '2026-12',
      theme: 'dark',
      wallets: [
        { ...cashWallet, openingBalancePaisa: 30000 }, // ৳300
        { ...bkashWallet, openingBalancePaisa: 20000 }, // ৳200
        { ...savingsWallet, openingBalancePaisa: 4700000 }, // ৳47,000
      ],
      categories: draft.categories,
      monthlyGoal: {
        baseSpendingLimitPaisa: 50000, // ৳500
        savingsTargetPaisa: 300000, // ৳3,000
      },
      tuitionStudents: [
        {
          name: 'Tanvir',
          monthlyFeePaisa: 500000, // ৳5,000
          expectedSalaryDay: 5,
          defaultWalletId: bkashWallet.id,
        },
      ],
      oldReceivables: [
        {
          contactName: 'Rahim',
          amountPaisa: 500000, // ৳5,000
          dueDate: '2027-01-15',
          note: 'Pre-app loan',
        },
      ],
    });

    expect(result.wallets).toHaveLength(3);
    expect(result.monthlyGoal?.monthKey).toBe('2026-12');
    expect(result.tuitionStudents).toHaveLength(1);
    expect(result.contacts).toHaveLength(1);
    expect(result.debtEntries).toHaveLength(1);
    expect(result.debtEntries[0]?.eventType).toBe('old_existing_due');
    expect(result.debtEntries[0]?.walletId).toBeNull();
    expect(result.debtEntries[0]?.linkedTransactionId).toBeNull();

    // Every parent category preserves a "General" sub-category.
    const parents = result.categories.filter((c) => c.parentId === null);
    for (const parent of parents) {
      expect(result.categories.some((c) => c.parentId === parent.id && c.name === 'General')).toBe(
        true,
      );
    }
    // Starter Fees/Charges and Tuition sub-categories present.
    expect(result.categories.some((c) => c.name === 'Fees/Charges')).toBe(true);
    expect(result.categories.some((c) => c.name === 'Tuition')).toBe(true);

    // Feed persisted Dexie data straight into Phase 3 accounting engine!
    const state = computeFullAccountingState(
      {
        wallets: await db.wallets.toArray(),
        categories: await db.categories.toArray(),
        transactions: await db.transactions.toArray(),
        transactionSplits: await db.transactionSplits.toArray(),
        recurringRules: await db.recurringRules.toArray(),
        recurringOccurrences: await db.recurringOccurrences.toArray(),
        tuitionStudents: await db.tuitionStudents.toArray(),
        contacts: await db.contacts.toArray(),
        debtEntries: await db.debtEntries.toArray(),
        monthlyGoals: await db.monthlyGoals.toArray(),
        savingsGoals: await db.savingsGoals.toArray(),
        categoryReallocations: await db.categoryReallocations.toArray(),
      },
      '2026-12',
      { todayLocalDate: '2026-12-29' },
    );

    expect(state.cashflow.openingRolloverPaisa).toBe(50000); // ৳500
    expect(state.cashflow.onBudgetIncomePaisa).toBe(0);
    expect(state.cashflow.totalIncomePaisa).toBe(0);
    expect(state.cashflow.onBudgetExpensePaisa).toBe(0);
    expect(state.cashflow.closingOnBudgetBalancePaisa).toBe(50000);
    expect(state.cashflow.totalWealthSavingsPaisa).toBe(4700000); // ৳47,000
    expect(state.cashflow.savings.netSavingsPaisa).toBe(0);
    expect(state.netWorth.baseNetWorthPaisa).toBe(4750000); // ৳47,500
    expect(state.netWorth.totalReceivablesOutstandingPaisa).toBe(500000); // ৳5,000
    expect(state.netWorth.netWorthWithDebtPaisa).toBe(5250000); // ৳52,500

    // Preferences singleton stored with theme.
    const prefs = await db.appPreferences.get(APP_PREFERENCES_SINGLETON_ID);
    expect(prefs?.theme).toBe('dark');

    // Every single written record is queued in outbox!
    const expectedDirtyCount =
      1 + // appPreferences
      result.wallets.length +
      result.categories.length +
      1 + // monthlyGoal
      result.tuitionStudents.length +
      result.contacts.length +
      result.debtEntries.length;
    expect(await outbox.countDirtyEntries()).toBe(expectedDirtyCount);

    // Double-submit guard: calling completeOnboarding again once wallets exist must fail cleanly!
    await expect(
      completeOnboarding(outbox, db, {
        currentMonthKey: '2026-12',
        wallets: draft.wallets,
        categories: draft.categories,
      }),
    ).rejects.toThrow(/already configured|already exist/i);
  });

  it('rejects starter TuitionStudent.defaultWalletId not matching a Step 1 wallet', async () => {
    const { db, outbox } = makeHarness('onboard-invalid-student-wallet');
    const draft = buildStarterOnboardingDraft({
      currentMonthKey: '2026-12',
      deviceId: 'dev-onboard-1',
      nowIso: FIXED_NOW,
    });

    await expect(
      completeOnboarding(outbox, db, {
        currentMonthKey: '2026-12',
        wallets: draft.wallets,
        categories: draft.categories,
        tuitionStudents: [
          {
            name: 'Orphan Wallet Student',
            monthlyFeePaisa: 300000,
            expectedSalaryDay: 10,
            defaultWalletId: 'non-existent-wallet-id',
          },
        ],
      }),
    ).rejects.toThrow(/wallet/i);

    expect(await db.wallets.count()).toBe(0);
    expect(await db.tuitionStudents.count()).toBe(0);
  });
});

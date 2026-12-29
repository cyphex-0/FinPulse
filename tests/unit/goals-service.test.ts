import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db';
import {
  applyNeutralizationDecision,
  computeGoalAlertsViewModel,
  formatNeutralizationBadgeText,
  loadAccountingSnapshotFromDb,
  shouldPromptNeutralization,
  upsertMonthlyGoal,
} from '../../src/client/features/goals/goals-service';
import {
  buildStarterOnboardingDraft,
  completeOnboarding,
} from '../../src/client/features/onboarding/onboarding-service';
import { createExpenseTransaction } from '../../src/client/features/transactions/transaction-service';
import { createSyncOutbox, type SyncOutbox } from '../../src/client/sync/outbox';

const openDbs: FinPulseDatabase[] = [];

function makeTestEnv(name: string) {
  const db = createFinPulseDb(name, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  openDbs.push(db);
  const outbox = createSyncOutbox(db, {
    getDeviceId: () => Promise.resolve('dev-goals-1'),
    now: () => new Date('2026-02-01T06:00:00.000Z'),
  });
  return { db, outbox };
}

async function seedWorkspaceWithOnboardingGoal(outbox: SyncOutbox, db: FinPulseDatabase) {
  const draft = buildStarterOnboardingDraft({
    currentMonthKey: '2026-01',
    deviceId: 'dev-goals-1',
    nowIso: '2026-01-01T06:00:00.000Z',
  });
  await completeOnboarding(outbox, db, {
    currentMonthKey: '2026-01',
    wallets: draft.wallets,
    categories: draft.categories,
    monthlyGoal: {
      baseSpendingLimitPaisa: 50000, // ৳500
      savingsTargetPaisa: 300000, // ৳3,000
    },
  });
  const wallets = await db.wallets.toArray();
  const categories = await db.categories.toArray();
  const cashWallet = wallets.find((w) => w.isOnBudget && w.isDefault);
  const foodSub = categories.find((c) => c.parentId !== null && c.name === 'Food');
  if (!cashWallet || !foodSub) throw new Error('Seed incomplete');
  return { cashWallet, foodSub };
}

const loadSnapshot = loadAccountingSnapshotFromDb;

describe('goals-service (Module 7 & Journey 4)', () => {
  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it('executes PRD Journey 4 end-to-end with reversible neutralization and backdated dynamic recalculation', async () => {
    const { db, outbox } = makeTestEnv('goals-j4');
    const { cashWallet, foodSub } = await seedWorkspaceWithOnboardingGoal(outbox, db);

    // Phase 5 Onboarding goal values are preserved untouched on partial updates.
    await upsertMonthlyGoal(outbox, db, '2026-01', { savingsTargetPaisa: 350000 });
    const janGoal = await db.monthlyGoals.where('monthKey').equals('2026-01').first();
    expect(janGoal?.baseSpendingLimitPaisa).toBe(50000);
    expect(janGoal?.savingsTargetPaisa).toBe(350000);

    // Jan spend ৳600 vs limit ৳500 => Red Alert (overspent by ৳100).
    await createExpenseTransaction(outbox, db, {
      walletId: cashWallet.id,
      subCategoryId: foodSub.id,
      totalAmountPaisa: 60000,
      date: '2026-01-15',
    });

    // Feb base limit ৳500 => prompts neutralization!
    await upsertMonthlyGoal(outbox, db, '2026-02', { baseSpendingLimitPaisa: 50000 });
    let vmFeb = computeGoalAlertsViewModel(await loadSnapshot(db), '2026-02', '2026-02-01');
    expect(vmFeb.prevLimit.alertTier).toBe('overspent');
    expect(vmFeb.prevLimit.rawOverspendPaisa).toBe(10000);
    expect(vmFeb.needsNeutralization).toBe(true);
    expect(shouldPromptNeutralization(vmFeb.prevLimit, vmFeb.currentLimit)).toBe(true);
    expect(vmFeb.prevLimit.overspendBadge.status).toBe('pending_review');

    // Option 1: Full Neutralize => Feb Effective Limit = ৳400; Jan badge = Neutralized in Feb.
    await applyNeutralizationDecision(outbox, db, '2026-02', { mode: 'full' });
    vmFeb = computeGoalAlertsViewModel(await loadSnapshot(db), '2026-02', '2026-02-01');
    expect(vmFeb.currentLimit.effectiveLimitPaisa).toBe(40000);
    expect(vmFeb.prevLimit.overspendBadge.status).toBe('neutralized');
    expect(vmFeb.prevLimit.overspendBadge.neutralizedInMonth).toBe('2026-02');
    expect(vmFeb.prevLimit.overspendBadge.neutralizedAmountPaisa).toBe(10000);
    expect(
      formatNeutralizationBadgeText(vmFeb.prevLimit.overspendBadge, (p) => `MASK:${String(p)}`),
    ).toBe('Overspent MASK:10000 • Neutralized in Feb 2026');

    // Option 2: Partial ৳50 => Feb Effective Limit = ৳450.
    await applyNeutralizationDecision(outbox, db, '2026-02', {
      mode: 'partial',
      manualPartialNeutralizePaisa: 5000,
    });
    vmFeb = computeGoalAlertsViewModel(await loadSnapshot(db), '2026-02', '2026-02-01');
    expect(vmFeb.currentLimit.effectiveLimitPaisa).toBe(45000);
    expect(vmFeb.prevLimit.overspendBadge.status).toBe('partial');

    // Reject partial > deficit.
    await expect(
      applyNeutralizationDecision(outbox, db, '2026-02', {
        mode: 'partial',
        manualPartialNeutralizePaisa: 20000,
      }),
    ).rejects.toThrow(/exceed/i);

    // Option 3: Fresh Start => Feb Effective Limit = ৳500; Jan badge = Unadjusted.
    await applyNeutralizationDecision(outbox, db, '2026-02', { mode: 'fresh_start' });
    vmFeb = computeGoalAlertsViewModel(await loadSnapshot(db), '2026-02', '2026-02-01');
    expect(vmFeb.currentLimit.effectiveLimitPaisa).toBe(50000);
    expect(vmFeb.prevLimit.overspendBadge.status).toBe('unadjusted');

    // Back to Full + backdated ৳40 expense in Jan => Feb drops dynamically to ৳360!
    await applyNeutralizationDecision(outbox, db, '2026-02', { mode: 'full' });
    await createExpenseTransaction(outbox, db, {
      walletId: cashWallet.id,
      subCategoryId: foodSub.id,
      totalAmountPaisa: 4000,
      date: '2026-01-20',
    });
    vmFeb = computeGoalAlertsViewModel(await loadSnapshot(db), '2026-02', '2026-02-01');
    expect(vmFeb.prevLimit.rawOverspendPaisa).toBe(14000);
    expect(vmFeb.currentLimit.effectiveLimitPaisa).toBe(36000);
  });

  it('tracks dual Budget Streaks skipping unset months and caps Effective Limit at 0 with no double-spill', async () => {
    const { db, outbox } = makeTestEnv('goals-streaks');
    const draft = buildStarterOnboardingDraft({
      currentMonthKey: '2026-01',
      deviceId: 'dev-goals-1',
      nowIso: '2026-01-01T06:00:00.000Z',
    });
    await completeOnboarding(outbox, db, {
      currentMonthKey: '2026-01',
      wallets: draft.wallets,
      categories: draft.categories,
    });
    const wallets = await db.wallets.toArray();
    const categories = await db.categories.toArray();
    const cashWallet = wallets.find((w) => w.isOnBudget && w.isDefault);
    const foodSub = categories.find((c) => c.parentId !== null && c.name === 'Food');
    if (!cashWallet || !foodSub) throw new Error('Seed incomplete');

    // Jan: limit ৳500, spend ৳300 (within!). Feb: unset (skipped!). Mar: limit ৳500, spend ৳400 (within!).
    await upsertMonthlyGoal(outbox, db, '2026-01', { baseSpendingLimitPaisa: 50000 });
    await upsertMonthlyGoal(outbox, db, '2026-03', { baseSpendingLimitPaisa: 50000 });
    await createExpenseTransaction(outbox, db, {
      walletId: cashWallet.id,
      subCategoryId: foodSub.id,
      totalAmountPaisa: 30000,
      date: '2026-01-10',
    });
    await createExpenseTransaction(outbox, db, {
      walletId: cashWallet.id,
      subCategoryId: foodSub.id,
      totalAmountPaisa: 40000,
      date: '2026-03-10',
    });

    const vmApr = computeGoalAlertsViewModel(await loadSnapshot(db), '2026-04', '2026-04-02');
    expect(vmApr.streaks.withinSpendingLimitStreak).toBe(2);

    // Apr limit ৳200, May limit ৳500; spend ৳1,000 in Apr => deficit ৳800; Full Neutralize in May floors at ৳0 with absorbedOverflow = ৳300.
    await upsertMonthlyGoal(outbox, db, '2026-04', { baseSpendingLimitPaisa: 20000 });
    await upsertMonthlyGoal(outbox, db, '2026-05', { baseSpendingLimitPaisa: 50000 });
    await createExpenseTransaction(outbox, db, {
      walletId: cashWallet.id,
      subCategoryId: foodSub.id,
      totalAmountPaisa: 100000,
      date: '2026-04-05',
    });
    await applyNeutralizationDecision(outbox, db, '2026-05', { mode: 'full' });
    const vmMay = computeGoalAlertsViewModel(await loadSnapshot(db), '2026-05', '2026-05-01');
    expect(vmMay.currentLimit.effectiveLimitPaisa).toBe(0);
    expect(vmMay.currentLimit.absorbedOverflowPaisa).toBe(30000);

    // Clearing baseSpendingLimitPaisa resets neutralizationMode back to 'none'.
    const cleared = await upsertMonthlyGoal(outbox, db, '2026-05', {
      baseSpendingLimitPaisa: null,
    });
    expect(cleared.baseSpendingLimitPaisa).toBeNull();
    expect(cleared.neutralizationMode).toBe('none');
    expect(cleared.manualPartialNeutralizePaisa).toBeNull();
  });
});

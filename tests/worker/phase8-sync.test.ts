/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db';
import {
  applyNeutralizationDecision,
  upsertMonthlyGoal,
} from '../../src/client/features/goals/goals-service';
import {
  buildStarterOnboardingDraft,
  completeOnboarding,
} from '../../src/client/features/onboarding/onboarding-service';
import {
  createRecurringRule,
  materializeRecurringOccurrences,
  skipOccurrenceCycle,
} from '../../src/client/features/recurring/recurring-service';
import { updateReminderPreferences } from '../../src/client/features/reminders/reminder-service';
import { dismissReviewRitualForMonth } from '../../src/client/features/review/review-service';
import { createSyncApiClient } from '../../src/client/sync/api-client';
import { createSyncCoordinator } from '../../src/client/sync/coordinator';
import { createSyncOutbox } from '../../src/client/sync/outbox';
import { SESSION_COOKIE_NAME } from '../../src/shared/auth';
import { signSessionJwt } from '../../src/worker/auth/session';
import { createApp } from '../../src/worker/index';

const TEST_ALLOWED_EMAIL = 'owner@example.invalid';
const TEST_CLIENT_ID = 'test-google-client-id.apps.example.invalid';
const TEST_SESSION_SECRET = 'synthetic-test-secret-key-at-least-32-bytes-0008';
const openDbs: FinPulseDatabase[] = [];

function getTestMigrations(): D1Migration[] {
  const candidate: unknown = Reflect.get(env, 'TEST_MIGRATIONS');
  if (!Array.isArray(candidate)) {
    throw new Error('TEST_MIGRATIONS binding is missing.');
  }
  return candidate as D1Migration[];
}

function makeEnv(): CloudflareBindings {
  return {
    ...env,
    ALLOWED_EMAIL: TEST_ALLOWED_EMAIL,
    GOOGLE_CLIENT_ID: TEST_CLIENT_ID,
    SESSION_JWT_SECRET: TEST_SESSION_SECRET,
  };
}

async function resetTables(): Promise<void> {
  const reverseSqlTables = [
    'category_reallocations',
    'debt_entries',
    'recurring_occurrences',
    'quick_templates',
    'transaction_splits',
    'transactions',
    'recurring_rules',
    'monthly_goals',
    'savings_goals',
    'tuition_students',
    'contacts',
    'wallets',
    'categories',
    'app_preferences',
  ];
  await env.DB.batch([
    ...reverseSqlTables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
    env.DB.prepare(
      "UPDATE sync_state SET current_seq = 0, updated_at = '1970-01-01T00:00:00.000Z' WHERE id = 1",
    ),
  ]);
}

async function mintCookie(now: Date): Promise<string> {
  const token = await signSessionJwt(
    {
      sub: 'owner-sub',
      email: TEST_ALLOWED_EMAIL,
      displayName: 'Owner',
      pictureUrl: null,
    },
    new TextEncoder().encode(TEST_SESSION_SECRET),
    now,
  );
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function makeDevice(name: string, deviceId: string, nowRef: { value: Date }, cookie: string) {
  const db = createFinPulseDb(name, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  openDbs.push(db);
  const outbox = createSyncOutbox(db, {
    getDeviceId: () => Promise.resolve(deviceId),
    now: () => nowRef.value,
  });
  const app = createApp();
  const api = createSyncApiClient('/api/sync', async (input, init) => {
    const headers = new Headers(init.headers);
    headers.set('cookie', cookie);
    const url = `https://finpulse.local${input}`;
    return await app.request(url, { ...init, headers }, makeEnv());
  });
  const coordinator = createSyncCoordinator({
    db,
    outbox,
    api,
    isOnline: () => true,
    now: () => nowRef.value,
    debounceMs: 0,
  });
  return { db, outbox, coordinator };
}

describe('Phase 8 -> D1 dual-device sync convergence', () => {
  beforeAll(async () => {
    await applyD1Migrations(env.DB, getTestMigrations());
  });

  beforeEach(async () => {
    await resetTables();
  });

  afterEach(async () => {
    await Promise.all(openDbs.splice(0).map((db) => db.delete()));
  });

  it('converges dual-device offline auto_deduct to exactly 1 transaction & 1 occurrence dated on dueDate, and syncs neutralization/review/reminder prefs', async () => {
    const clock = { value: new Date('2026-12-01T06:00:00.000Z') };
    // Mint JWT against current wall time so workerd accepts the 7-day session cookie.
    const cookie = await mintCookie(new Date());

    const devA = makeDevice('p8-dev-a', 'dev-a', clock, cookie);
    const devB = makeDevice('p8-dev-b', 'dev-b', clock, cookie);

    try {
      // Device A creates workspace + auto_deduct rule due on 2026-12-05 (future on Dec 1).
      const draft = buildStarterOnboardingDraft({
        currentMonthKey: '2026-12',
        deviceId: 'dev-a',
        nowIso: clock.value.toISOString(),
      });
      await completeOnboarding(devA.outbox, devA.db, {
        currentMonthKey: '2026-12',
        wallets: draft.wallets,
        categories: draft.categories,
      });
      const wallets = await devA.db.wallets.toArray();
      const cats = await devA.db.categories.toArray();
      const cash = wallets.find((w) => w.isOnBudget && w.isDefault);
      const food = cats.find((c) => c.parentId !== null && c.name === 'Food');
      if (!cash || !food) throw new Error('Expected starter cash wallet & Food sub-category.');

      const rule = await createRecurringRule(devA.outbox, devA.db, {
        title: 'Fiber Net',
        amountPaisa: 90000,
        subCategoryId: food.id,
        defaultWalletId: cash.id,
        frequency: 'monthly',
        dueDay: 5,
        anchorDate: '2026-12-05',
        mode: 'auto_deduct',
      });

      // On Dec 1, auto_deduct creates ZERO pending occurrence rows locally.
      await materializeRecurringOccurrences(devA.outbox, devA.db, {
        todayLocalDate: '2026-12-01',
        timeZone: 'Asia/Dhaka',
        viewMonthKey: '2026-12',
      });
      expect(await devA.db.recurringOccurrences.count()).toBe(0);

      // Sync A -> D1 -> B (bootstrap).
      await devA.coordinator.triggerSync('manual');
      const snapA = devA.coordinator.getSnapshot();
      expect(snapA.errorMessage, `devA sync error: ${String(snapA.errorKind)}`).toBeNull();
      await devB.coordinator.triggerSync('manual');
      const snapB = devB.coordinator.getSnapshot();
      expect(snapB.errorMessage, `devB sync error: ${String(snapB.errorKind)}`).toBeNull();
      expect(await devB.db.recurringRules.count()).toBe(1);
      expect(await devB.db.recurringOccurrences.count()).toBe(0);

      // Advance to Dec 10; BOTH Device A and Device B independently materialize OFFLINE!
      clock.value = new Date('2026-12-10T06:00:00.000Z');
      const matA = await materializeRecurringOccurrences(devA.outbox, devA.db, {
        todayLocalDate: '2026-12-10',
        timeZone: 'Asia/Dhaka',
      });
      const matB = await materializeRecurringOccurrences(devB.outbox, devB.db, {
        todayLocalDate: '2026-12-10',
        timeZone: 'Asia/Dhaka',
      });
      expect(matA.autoDeducted).toHaveLength(1);
      expect(matB.autoDeducted).toHaveLength(1);
      const txAId = matA.autoDeducted[0]?.transaction.id;
      const occAId = matA.autoDeducted[0]?.occurrence.id;
      const txBId = matB.autoDeducted[0]?.transaction.id;
      const occBId = matB.autoDeducted[0]?.occurrence.id;
      expect(txAId).not.toBe(txBId);
      expect(occAId).not.toBe(occBId);

      // Device A syncs first (wins on D1). Device B syncs second (receives unique_conflict & converges).
      await devA.coordinator.triggerSync('manual');
      clock.value = new Date('2026-12-10T06:01:00.000Z');
      await devB.coordinator.triggerSync('manual');

      // Check D1 directly: strictly 1 transaction and 1 occurrence, dated strictly on dueDate 2026-12-05!
      const d1Txs = await env.DB.prepare(
        'SELECT id, date, total_amount_paisa FROM transactions WHERE recurring_rule_id = ?1',
      )
        .bind(rule.id)
        .all();
      const d1Occs = await env.DB.prepare(
        'SELECT id, linked_transaction_id, scheduled_date, status FROM recurring_occurrences WHERE rule_id = ?1',
      )
        .bind(rule.id)
        .all();
      expect(d1Txs.results).toHaveLength(1);
      expect(d1Occs.results).toHaveLength(1);
      expect(d1Txs.results[0]?.['id']).toBe(txAId);
      expect(d1Txs.results[0]?.['date']).toBe('2026-12-05');
      expect(d1Txs.results[0]?.['total_amount_paisa']).toBe(90000);
      expect(d1Occs.results[0]?.['id']).toBe(occAId);
      expect(d1Occs.results[0]?.['linked_transaction_id']).toBe(txAId);

      // Device B converged to Device A's exact winning IDs with zero duplicates!
      const bTxs = await devB.db.transactions.where('recurringRuleId').equals(rule.id).toArray();
      const bOccs = await devB.db.recurringOccurrences.where('ruleId').equals(rule.id).toArray();
      expect(bTxs).toHaveLength(1);
      expect(bTxs[0]?.id).toBe(txAId);
      expect(bTxs[0]?.date).toBe('2026-12-05');
      expect(bOccs).toHaveLength(1);
      expect(bOccs[0]?.id).toBe(occAId);

      // Sync monthly goal neutralization, dismissed review months, and reminder settings A -> B.
      clock.value = new Date('2026-12-10T06:02:00.000Z');
      await upsertMonthlyGoal(devA.outbox, devA.db, '2026-12', { baseSpendingLimitPaisa: 50000 });
      await applyNeutralizationDecision(devA.outbox, devA.db, '2026-12', {
        mode: 'fresh_start',
      });
      await dismissReviewRitualForMonth(devA.outbox, devA.db, '2026-12');
      await updateReminderPreferences(devA.outbox, devA.db, {
        dailyCheckInTime: '21:30',
        upcomingBillReminderDays: 5,
      });
      await devA.coordinator.triggerSync('manual');
      await devB.coordinator.triggerSync('manual');

      const bGoal = await devB.db.monthlyGoals.where('monthKey').equals('2026-12').first();
      const bPrefs = await devB.db.appPreferences.get('default');
      expect(bGoal?.baseSpendingLimitPaisa).toBe(50000);
      expect(bGoal?.neutralizationMode).toBe('fresh_start');
      expect(bPrefs?.dismissedReviewMonths).toContain('2026-12');
      expect(bPrefs?.dailyCheckInTime).toBe('21:30');
      expect(bPrefs?.upcomingBillReminderDays).toBe(5);
    } finally {
      devA.coordinator.dispose();
      devB.coordinator.dispose();
    }
  });

  it('cleans up an orphaned auto_deduct tx across D1 & both devices when remote offline Skip wins', async () => {
    const clock = { value: new Date('2026-12-01T06:00:00.000Z') };
    const cookie = await mintCookie(new Date());

    const devA = makeDevice('p8-skip-a', 'dev-a', clock, cookie);
    const devB = makeDevice('p8-skip-b', 'dev-b', clock, cookie);

    try {
      const draft = buildStarterOnboardingDraft({
        currentMonthKey: '2026-12',
        deviceId: 'dev-a',
        nowIso: clock.value.toISOString(),
      });
      await completeOnboarding(devA.outbox, devA.db, {
        currentMonthKey: '2026-12',
        wallets: draft.wallets,
        categories: draft.categories,
      });
      const cash = (await devA.db.wallets.toArray()).find((w) => w.isOnBudget && w.isDefault);
      const food = (await devA.db.categories.toArray()).find(
        (c) => c.parentId !== null && c.name === 'Food',
      );
      if (!cash || !food) throw new Error('Seed incomplete');

      const rule = await createRecurringRule(devA.outbox, devA.db, {
        title: 'Club Fee',
        amountPaisa: 50000,
        subCategoryId: food.id,
        defaultWalletId: cash.id,
        frequency: 'monthly',
        dueDay: 5,
        anchorDate: '2026-12-05',
        mode: 'auto_deduct',
      });
      await devA.coordinator.triggerSync('manual');
      await devB.coordinator.triggerSync('manual');

      // Device A skips 2026-12 offline; Device B auto-deducts 2026-12 offline.
      clock.value = new Date('2026-12-06T06:00:00.000Z');
      await skipOccurrenceCycle(devA.outbox, devA.db, {
        ruleId: rule.id,
        cycleKey: '2026-12',
        scheduledDate: '2026-12-05',
      });
      const matB = await materializeRecurringOccurrences(devB.outbox, devB.db, {
        todayLocalDate: '2026-12-06',
        timeZone: 'Asia/Dhaka',
      });
      expect(matB.autoDeducted).toHaveLength(1);

      // Device A syncs skip first; Device B syncs auto-deduct second -> trailing orphan cleanup!
      await devA.coordinator.triggerSync('manual');
      clock.value = new Date('2026-12-06T06:01:00.000Z');
      await devB.coordinator.triggerSync('manual');
      await devA.coordinator.triggerSync('manual');

      const activeD1Txs = await env.DB.prepare(
        'SELECT id FROM transactions WHERE recurring_rule_id = ?1 AND deleted_at IS NULL',
      )
        .bind(rule.id)
        .all();
      const d1Occs = await env.DB.prepare(
        'SELECT status FROM recurring_occurrences WHERE rule_id = ?1',
      )
        .bind(rule.id)
        .all();
      expect(activeD1Txs.results).toHaveLength(0);
      expect(d1Occs.results).toHaveLength(1);
      expect(d1Occs.results[0]?.['status']).toBe('skipped');

      const activeATxs = (
        await devA.db.transactions.where('recurringRuleId').equals(rule.id).toArray()
      ).filter((t) => t.deletedAt === null);
      const activeBTxs = (
        await devB.db.transactions.where('recurringRuleId').equals(rule.id).toArray()
      ).filter((t) => t.deletedAt === null);
      expect(activeATxs).toHaveLength(0);
      expect(activeBTxs).toHaveLength(0);
    } finally {
      devA.coordinator.dispose();
      devB.coordinator.dispose();
    }
  });
});

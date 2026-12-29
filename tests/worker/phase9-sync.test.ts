/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db';
import {
  buildStarterOnboardingDraft,
  completeOnboarding,
} from '../../src/client/features/onboarding/onboarding-service';
import {
  archiveSavingsGoal,
  createSavingsGoal,
  reorderSavingsGoals,
  softDeleteSavingsGoal,
  updateSavingsGoal,
  updateShowAllTimeSavingsOnHome,
} from '../../src/client/features/savings/savings-service';
import { createSyncApiClient } from '../../src/client/sync/api-client';
import { createSyncCoordinator } from '../../src/client/sync/coordinator';
import { createSyncOutbox } from '../../src/client/sync/outbox';
import { SESSION_COOKIE_NAME } from '../../src/shared/auth';
import { signSessionJwt } from '../../src/worker/auth/session';
import { createApp } from '../../src/worker/index';

const TEST_ALLOWED_EMAIL = 'owner@example.invalid';
const TEST_CLIENT_ID = 'test-google-client-id.apps.example.invalid';
const TEST_SESSION_SECRET = 'synthetic-test-secret-key-at-least-32-bytes-0009';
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

describe('Phase 9 -> D1 Savings Center & preferences sync', () => {
  beforeAll(async () => {
    await applyD1Migrations(env.DB, getTestMigrations());
  });

  beforeEach(async () => {
    await resetTables();
  });

  afterEach(async () => {
    await Promise.all(openDbs.splice(0).map((db) => db.delete()));
  });

  it('syncs Sinking Funds CRUD (incl. over-allocation, reorder, archive, delete) and showAllTimeSavingsOnHome across devices', async () => {
    const clock = { value: new Date('2026-12-15T06:00:00.000Z') };
    const cookie = await mintCookie(new Date());

    const devA = makeDevice('p9-dev-a', 'dev-a', clock, cookie);
    const devB = makeDevice('p9-dev-b', 'dev-b', clock, cookie);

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

      const emergency = await createSavingsGoal(devA.outbox, devA.db, {
        name: 'জরুরি তহবিল',
        targetAmountPaisa: 6000000,
        allocatedAmountPaisa: 5000000, // deliberately exceeds starter ৳47,000 Savings Wallet
        targetDate: '2027-06-30',
        icon: 'shield',
        color: '#047857',
      });
      const laptop = await createSavingsGoal(devA.outbox, devA.db, {
        name: 'Laptop Fund',
        targetAmountPaisa: 8000000,
        allocatedAmountPaisa: 1000000,
      });

      clock.value = new Date('2026-12-15T06:01:00.000Z');
      await updateSavingsGoal(devA.outbox, devA.db, {
        id: laptop.id,
        name: 'Laptop Fund',
        targetAmountPaisa: 8500000,
        allocatedAmountPaisa: 1200000,
        targetDate: '2027-12-31',
        icon: 'sparkles',
        color: '#0284c7',
      });
      await reorderSavingsGoals(devA.outbox, devA.db, [laptop.id, emergency.id]);
      await archiveSavingsGoal(devA.outbox, devA.db, emergency.id);
      await updateShowAllTimeSavingsOnHome(devA.outbox, devA.db, true);

      await devA.coordinator.triggerSync('manual');
      expect(devA.coordinator.getSnapshot().errorMessage).toBeNull();
      await devB.coordinator.triggerSync('manual');
      expect(devB.coordinator.getSnapshot().errorMessage).toBeNull();

      const bGoals = await devB.db.savingsGoals.toArray();
      const bEm = bGoals.find((g) => g.id === emergency.id);
      const bLap = bGoals.find((g) => g.id === laptop.id);
      expect(bEm?.name).toBe('জরুরি তহবিল');
      expect(bEm?.isArchived).toBe(true);
      expect(bEm?.allocatedAmountPaisa).toBe(5000000);
      expect(bEm?.sortOrder).toBe(1);
      expect(bLap?.targetAmountPaisa).toBe(8500000);
      expect(bLap?.allocatedAmountPaisa).toBe(1200000);
      expect(bLap?.sortOrder).toBe(0);

      const bPrefs = await devB.db.appPreferences.get('default');
      expect(bPrefs?.showAllTimeSavingsOnHome).toBe(true);

      // Soft-delete propagates cleanly to Device B
      clock.value = new Date('2026-12-15T06:02:00.000Z');
      await softDeleteSavingsGoal(devA.outbox, devA.db, laptop.id);
      await devA.coordinator.triggerSync('manual');
      await devB.coordinator.triggerSync('manual');

      const bLapAfter = await devB.db.savingsGoals.get(laptop.id);
      expect(bLapAfter?.deletedAt).not.toBeNull();
    } finally {
      devA.coordinator.dispose();
      devB.coordinator.dispose();
    }
  });
});

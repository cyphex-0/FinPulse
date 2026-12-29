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
import { createQuickTemplate } from '../../src/client/features/transactions/template-service';
import {
  createExpenseTransaction,
  updatePresetAmounts,
} from '../../src/client/features/transactions/transaction-service';
import { createSyncOutbox } from '../../src/client/sync/outbox';
import { SESSION_COOKIE_NAME } from '../../src/shared/auth';
import { syncPullResponseSchema, syncPushResponseSchema } from '../../src/shared/sync';
import { signSessionJwt } from '../../src/worker/auth/session';
import { createApp } from '../../src/worker/index';

const TEST_ALLOWED_EMAIL = 'owner@example.invalid';
const TEST_CLIENT_ID = 'test-google-client-id.apps.example.invalid';
const TEST_SESSION_SECRET = 'synthetic-test-secret-key-at-least-32-bytes-0006';
const BASE_NOW = new Date('2026-12-30T08:00:00.000Z');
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

async function mintCookie(): Promise<string> {
  const token = await signSessionJwt(
    {
      sub: 'owner-sub',
      email: TEST_ALLOWED_EMAIL,
      displayName: 'Owner',
      pictureUrl: null,
    },
    new TextEncoder().encode(TEST_SESSION_SECRET),
    BASE_NOW,
  );
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function makeDb(name: string): FinPulseDatabase {
  const db = createFinPulseDb(name, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  openDbs.push(db);
  return db;
}

describe('Phase 6 -> D1 sync integration', () => {
  beforeAll(async () => {
    await applyD1Migrations(env.DB, getTestMigrations());
  });

  beforeEach(async () => {
    await resetTables();
  });

  afterEach(async () => {
    await Promise.all(openDbs.splice(0).map((db) => db.delete()));
  });

  it('pushes and pulls split receipts, quick templates, and custom preset chips through D1 cleanly', async () => {
    const db = makeDb('phase6-d1-sync');
    const outbox = createSyncOutbox(db, {
      getDeviceId: () => Promise.resolve('dev-p6-d1'),
      now: () => BASE_NOW,
    });

    const draft = buildStarterOnboardingDraft({
      currentMonthKey: '2026-12',
      deviceId: 'dev-p6-d1',
      nowIso: BASE_NOW.toISOString(),
    });
    await completeOnboarding(outbox, db, {
      currentMonthKey: '2026-12',
      wallets: draft.wallets,
      categories: draft.categories,
    });

    const wallets = await db.wallets.toArray();
    const cash = wallets.find((w) => w.isDefault && w.isOnBudget);
    const subs = (await db.categories.toArray()).filter(
      (c) => c.parentId !== null && c.role === 'expense',
    );
    const food = subs.find((c) => c.name === 'Food') ?? subs[0];
    const transport = subs.find((c) => c.name === 'Transport') ?? subs[1] ?? subs[0];
    if (cash === undefined || food === undefined || transport === undefined) {
      throw new Error('Expected starter cash wallet and expense sub-categories.');
    }

    await updatePresetAmounts(outbox, db, [1500, 3000, 5000, 10000]);

    await createExpenseTransaction(outbox, db, {
      id: 'tx-p6-split',
      walletId: cash.id,
      totalAmountPaisa: 80000,
      date: '2026-12-30',
      note: 'Supermarket',
      tags: ['groceries'],
      isSplit: true,
      splits: [
        {
          id: 'sp-p6-1',
          subCategoryId: food.id,
          amountPaisa: 50000,
          necessity: 'essential',
          tags: ['kitchen'],
        },
        {
          id: 'sp-p6-2',
          subCategoryId: transport.id,
          amountPaisa: 30000,
          necessity: 'want',
          tags: ['ride'],
        },
      ],
    });

    await createQuickTemplate(outbox, db, {
      id: 'tpl-p6-1',
      title: 'Varsity Rickshaw',
      kind: 'expense',
      amountPaisa: 3000,
      subCategoryId: transport.id,
      walletId: cash.id,
      necessity: 'essential',
      tags: ['campus'],
      note: 'Daily ride',
    });

    const dirty = await outbox.listDirtyEntries();
    const app = createApp({ now: () => BASE_NOW });
    const cookie = await mintCookie();

    // Push in chunks of 49 respecting D1 50-statement batch cap
    for (let i = 0; i < dirty.length; i += 49) {
      const chunk = dirty.slice(i, i + 49).map((entry) => entry.record);
      const pushRes = await app.request(
        '/api/sync/push',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ records: chunk }),
        },
        makeEnv(),
      );
      expect(pushRes.status).toBe(200);
      const parsed = syncPushResponseSchema.parse(await pushRes.json());
      const rejected = parsed.results.filter((r) => r.status === 'rejected');
      expect(rejected).toEqual([]);
    }

    // Pull back and confirm split header, 2 splits, template, and preset amounts all landed
    const pulledCounts = new Map<string, number>();
    let token: string | null = null;
    do {
      const url =
        token !== null
          ? `/api/sync/pull?sinceSeq=0&limit=100&token=${encodeURIComponent(token)}`
          : '/api/sync/pull?sinceSeq=0&limit=100';
      const pullRes = await app.request(url, { headers: { cookie } }, makeEnv());
      expect(pullRes.status).toBe(200);
      const page = syncPullResponseSchema.parse(await pullRes.json());
      for (const item of page.changes) {
        pulledCounts.set(item.table, (pulledCounts.get(item.table) ?? 0) + 1);
        if (item.table === 'appPreferences') {
          expect(item.record.presetAmountsPaisa).toEqual([1500, 3000, 5000, 10000]);
        }
      }
      token = page.hasMore ? page.nextToken : null;
    } while (token !== null);

    expect(pulledCounts.get('transactions')).toBe(1);
    expect(pulledCounts.get('transactionSplits')).toBe(2);
    expect(pulledCounts.get('quickTemplates')).toBe(1);
  });
});

/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db';
import { createCategoryReallocation } from '../../src/client/features/categories/category-service';
import {
  buildStarterOnboardingDraft,
  completeOnboarding,
} from '../../src/client/features/onboarding/onboarding-service';
import {
  createTransferWithOptionalFee,
  findDefaultFeeSubCategory,
  softDeleteTransferWithFeeCascade,
} from '../../src/client/features/transfers/transfer-service';
import { reconcileWalletBalance } from '../../src/client/features/wallets/wallet-service';
import { createSyncOutbox } from '../../src/client/sync/outbox';
import { SESSION_COOKIE_NAME } from '../../src/shared/auth';
import {
  SYNC_BATCH_MAX_RECORDS_PER_CHUNK,
  syncPullResponseSchema,
  syncPushResponseSchema,
} from '../../src/shared/sync';
import { signSessionJwt } from '../../src/worker/auth/session';
import { createApp } from '../../src/worker/index';

const TEST_ALLOWED_EMAIL = 'owner@example.invalid';
const TEST_CLIENT_ID = 'test-google-client-id.apps.example.invalid';
const TEST_SESSION_SECRET = 'synthetic-test-secret-key-at-least-32-bytes-0005';
const BASE_NOW = new Date('2026-12-29T18:00:00.000Z');
const BASE_NOW_ISO = BASE_NOW.toISOString();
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

describe('Phase 5 -> D1 sync integration', () => {
  const app = createApp({ now: () => BASE_NOW });
  let cookie = '';

  beforeAll(async () => {
    await applyD1Migrations(env.DB, getTestMigrations());
    cookie = await mintCookie();
  });

  beforeEach(async () => {
    await resetTables();
  });

  afterEach(async () => {
    await Promise.all(openDbs.splice(0).map((db) => db.delete()));
  });

  it('pushes Onboarding + Reconciliation + Reallocation + Transfer/Fee cascade cleanly to D1 and pulls back with zero FK errors', async () => {
    const db = makeDb('p5-d1-sync');
    let tick = 0;
    const outbox = createSyncOutbox(db, {
      getDeviceId: () => Promise.resolve('dev-phase5'),
      now: () => {
        tick += 1;
        return new Date(BASE_NOW.getTime() + tick * 100);
      },
    });

    const draft = buildStarterOnboardingDraft({
      currentMonthKey: '2026-12',
      deviceId: 'dev-phase5',
      nowIso: BASE_NOW_ISO,
    });
    const cash = draft.wallets[0];
    const bkash = draft.wallets[1];
    const savings = draft.wallets[2];
    if (!cash || !bkash || !savings) {
      throw new Error('Expected starter wallets.');
    }

    const onboarded = await completeOnboarding(outbox, db, {
      currentMonthKey: '2026-12',
      wallets: [
        { ...cash, openingBalancePaisa: 30000 },
        { ...bkash, openingBalancePaisa: 20000 },
        { ...savings, openingBalancePaisa: 4700000 },
      ],
      categories: draft.categories,
      monthlyGoal: {
        baseSpendingLimitPaisa: 50000,
        savingsTargetPaisa: 300000,
      },
      tuitionStudents: [
        {
          name: 'Tanvir',
          monthlyFeePaisa: 500000,
          expectedSalaryDay: 5,
          defaultWalletId: bkash.id,
        },
      ],
      oldReceivables: [
        {
          contactName: 'Rahim',
          amountPaisa: 500000,
          dueDate: '2027-01-15',
          note: 'Old loan',
        },
      ],
    });

    const feesCat = findDefaultFeeSubCategory(onboarded.categories);
    const foodCat = onboarded.categories.find((c) => c.name === 'Food');
    const transportCat = onboarded.categories.find((c) => c.name === 'Transport');
    if (!feesCat || !foodCat || !transportCat) {
      throw new Error('Expected starter categories.');
    }

    const cashWallet = onboarded.wallets[0];
    const bkashWallet = onboarded.wallets[1];
    if (!cashWallet || !bkashWallet) {
      throw new Error('Expected wallets.');
    }

    // Reconciliation
    await reconcileWalletBalance(outbox, db, {
      walletId: cashWallet.id,
      actualCountedPaisa: 28000,
      adjustmentDate: '2026-12-29',
      occurredAt: BASE_NOW_ISO,
    });

    // Reallocation
    await createCategoryReallocation(outbox, db, {
      monthKey: '2026-12',
      fromSubCategoryId: foodCat.id,
      toSubCategoryId: transportCat.id,
      amountPaisa: 5000,
      note: 'Bus bump',
    });

    // Transfer + linked fee
    const transferRes = await createTransferWithOptionalFee(outbox, {
      sourceWallet: bkashWallet,
      targetWallet: cashWallet,
      amountPaisa: 10000,
      date: '2026-12-29',
      occurredAt: BASE_NOW_ISO,
      fee: { amountPaisa: 185, subCategoryId: feesCat.id },
      note: 'Cash-out',
    });

    // Cascade delete transfer + fee and verify tombstones sync cleanly too!
    const deletedRes = await softDeleteTransferWithFeeCascade(outbox, db, transferRes.transfer.id);
    expect(deletedRes).toHaveLength(2);

    const dirtyEntries = await outbox.listDirtyEntries();
    expect(dirtyEntries.length).toBeGreaterThan(20);

    for (let i = 0; i < dirtyEntries.length; i += SYNC_BATCH_MAX_RECORDS_PER_CHUNK) {
      const chunk = dirtyEntries.slice(i, i + SYNC_BATCH_MAX_RECORDS_PER_CHUNK);
      const pushRes = await app.request(
        '/api/sync/push',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: cookie,
          },
          body: JSON.stringify({ records: chunk.map((c) => c.record) }),
        },
        makeEnv(),
      );
      expect(pushRes.status).toBe(200);
      const parsed = syncPushResponseSchema.parse(await pushRes.json());
      for (const outcome of parsed.results) {
        expect(outcome.status, `${outcome.table}:${outcome.id}`).toBe('accepted');
      }
    }

    // Pull everything back from cursor 0 to confirm zero skips & Bengali UTF-8 preservation.
    let pulledCount = 0;
    let token: string | null = null;
    const pulledWallets: string[] = [];
    for (let guard = 0; guard < 10; guard += 1) {
      const url =
        token !== null
          ? `/api/sync/pull?token=${encodeURIComponent(token)}&limit=100`
          : '/api/sync/pull?sinceSeq=0&limit=100';
      const pullRes = await app.request(url, { headers: { Cookie: cookie } }, makeEnv());
      expect(pullRes.status).toBe(200);
      const parsed = syncPullResponseSchema.parse(await pullRes.json());
      pulledCount += parsed.changes.length;
      for (const change of parsed.changes) {
        if (change.table === 'wallets') {
          pulledWallets.push(change.record.name);
        }
      }
      if (!parsed.hasMore || parsed.nextToken === null) {
        break;
      }
      token = parsed.nextToken;
    }

    expect(pulledCount).toBe(dirtyEntries.length);
    expect(pulledWallets).toContain('মানিব্যাগ');
  });
});

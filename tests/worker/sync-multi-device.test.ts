/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db/index';
import {
  SyncAuthError,
  SyncHttpError,
  type SyncApiClient,
  type SyncPullParams,
} from '../../src/client/sync/api-types';
import { createSyncCoordinator, type SyncCoordinator } from '../../src/client/sync/coordinator';
import { createSyncOutbox, type SyncOutbox } from '../../src/client/sync/outbox';
import { SESSION_COOKIE_NAME } from '../../src/shared/auth';
import {
  syncPullResponseSchema,
  syncPurgeItemsResponseSchema,
  syncPurgeResponseSchema,
  syncPushResponseSchema,
} from '../../src/shared/sync';
import { signSessionJwt } from '../../src/worker/auth/session';
import { createApp } from '../../src/worker/index';

const TEST_ALLOWED_EMAIL = 'owner@example.invalid';
const TEST_CLIENT_ID = 'test-google-client-id.apps.example.invalid';
const TEST_SESSION_SECRET = 'synthetic-test-secret-key-at-least-32-bytes-0001';
const BASE_NOW = new Date('2026-12-29T12:00:00.000Z');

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

interface SimulatedDevice {
  readonly id: string;
  readonly db: FinPulseDatabase;
  readonly outbox: SyncOutbox;
  readonly coordinator: SyncCoordinator;
  setClock: (iso: string) => void;
}

const activeDevices: SimulatedDevice[] = [];

function createWorkerApiAdapter(
  app: ReturnType<typeof createApp>,
  getCookie: () => string,
): SyncApiClient {
  return {
    async push(request) {
      const res = await app.request(
        'https://finpulse.example/api/sync/push',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: getCookie() },
          body: JSON.stringify(request),
        },
        makeEnv(),
      );
      if (res.status === 401) throw new SyncAuthError();
      if (!res.ok) throw new SyncHttpError(res.status, `Push failed ${String(res.status)}`);
      return syncPushResponseSchema.parse(await res.json());
    },
    async pull(params: SyncPullParams) {
      const qs = new URLSearchParams();
      if (params.token !== undefined) qs.set('token', params.token);
      else if (params.sinceSeq !== undefined) qs.set('sinceSeq', String(params.sinceSeq));
      if (params.limit !== undefined) qs.set('limit', String(params.limit));
      const res = await app.request(
        `https://finpulse.example/api/sync/pull?${qs.toString()}`,
        { headers: { Cookie: getCookie() } },
        makeEnv(),
      );
      if (res.status === 401) throw new SyncAuthError();
      if (!res.ok) throw new SyncHttpError(res.status, `Pull failed ${String(res.status)}`);
      return syncPullResponseSchema.parse(await res.json());
    },
    async purge(retentionDays) {
      const res = await app.request(
        'https://finpulse.example/api/sync/purge',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: getCookie() },
          body: JSON.stringify(retentionDays !== undefined ? { retentionDays } : {}),
        },
        makeEnv(),
      );
      if (res.status === 401) throw new SyncAuthError();
      if (!res.ok) throw new SyncHttpError(res.status, `Purge failed ${String(res.status)}`);
      return syncPurgeResponseSchema.parse(await res.json());
    },
    async purgeItems(request) {
      const res = await app.request(
        'https://finpulse.example/api/sync/purge-items',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: getCookie() },
          body: JSON.stringify(request),
        },
        makeEnv(),
      );
      if (res.status === 401) throw new SyncAuthError();
      if (!res.ok) throw new SyncHttpError(res.status, `Purge items failed ${String(res.status)}`);
      return syncPurgeItemsResponseSchema.parse(await res.json());
    },
  };
}

function createDevice(
  deviceId: string,
  app: ReturnType<typeof createApp>,
  getCookie: () => string,
  initialIso: string,
  pullPageSize = 5,
): SimulatedDevice {
  let clockIso = initialIso;
  const db = createFinPulseDb(`finpulse-sim-${deviceId}`, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  const outbox = createSyncOutbox(db, {
    getDeviceId: () => Promise.resolve(deviceId),
    now: () => new Date(clockIso),
  });
  const coordinator = createSyncCoordinator({
    db,
    outbox,
    api: createWorkerApiAdapter(app, getCookie),
    isOnline: () => true,
    now: () => new Date(clockIso),
    pullPageSize,
    maxRetries: 0,
  });

  const dev: SimulatedDevice = {
    id: deviceId,
    db,
    outbox,
    coordinator,
    setClock(iso: string) {
      clockIso = iso;
    },
  };
  activeDevices.push(dev);
  return dev;
}

describe('multi-device end-to-end sync convergence (Dexie <-> real workerd D1)', () => {
  let serverClock = BASE_NOW;
  let validCookie = '';
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    await applyD1Migrations(env.DB, getTestMigrations());
    app = createApp({ now: () => serverClock });
    const jwt = await signSessionJwt(
      { sub: 'owner-sub', email: TEST_ALLOWED_EMAIL, displayName: 'Owner', pictureUrl: null },
      new TextEncoder().encode(TEST_SESSION_SECRET),
      BASE_NOW,
    );
    validCookie = `${SESSION_COOKIE_NAME}=${jwt}`;
  });

  beforeEach(async () => {
    serverClock = BASE_NOW;
    await resetTables();
  });

  afterEach(() => {
    while (activeDevices.length > 0) {
      const dev = activeDevices.pop();
      dev?.coordinator.dispose();
      dev?.db.close();
    }
  });

  it('converges LWW edits, offline tombstones (no resurrection), duplicate (ruleId, cycleKey), and fresh-device C multi-page shared-syncSeq bootstrap', async () => {
    const devA = createDevice('dev-a', app, () => validCookie, '2026-12-29T12:00:00.000Z', 4);
    const devB = createDevice('dev-b', app, () => validCookie, '2026-12-29T12:00:00.000Z', 4);
    const devC = createDevice('dev-c', app, () => validCookie, '2026-12-29T12:00:00.000Z', 4);

    // 1. Device A seeds base schema + 12 wallets (shares ONE syncSeq, > 2 pages at pageSize=4)
    await devA.outbox.putSyncedRecordsBatch([
      {
        table: 'categories',
        record: {
          id: 'cat-root',
          name: 'General',
          parentId: null,
          role: 'expense',
          icon: 'folder',
          color: '#64748b',
          sortOrder: 0,
          monthlyCapPaisa: null,
          pinToHome: false,
          isArchived: false,
        },
      },
      {
        table: 'categories',
        record: {
          id: 'cat-bills',
          name: 'Bills',
          parentId: 'cat-root',
          role: 'expense',
          icon: 'zap',
          color: '#f59e0b',
          sortOrder: 1,
          monthlyCapPaisa: 300000,
          pinToHome: true,
          isArchived: false,
        },
      },
      {
        table: 'wallets',
        record: {
          id: 'w-cash',
          name: 'মানিব্যাগ',
          icon: 'wallet',
          color: '#10b981',
          sortOrder: 0,
          isOnBudget: true,
          containerType: 'spending',
          isDefault: true,
          openingBalancePaisa: 500000,
          openingEffectiveDate: '2026-12-01',
          isArchived: false,
        },
      },
      ...Array.from({ length: 11 }, (_, i) => ({
        table: 'wallets' as const,
        record: {
          id: `w-extra-${String(i + 1).padStart(2, '0')}`,
          name: `Wallet ${String(i + 1)}`,
          icon: 'wallet',
          color: '#3b82f6',
          sortOrder: i + 1,
          isOnBudget: true,
          containerType: 'spending' as const,
          isDefault: false,
          openingBalancePaisa: 1000,
          openingEffectiveDate: '2026-12-01',
          isArchived: false,
        },
      })),
      {
        table: 'recurringRules',
        record: {
          id: 'rule-wifi',
          title: 'Wi-Fi',
          amountPaisa: 100000,
          subCategoryId: 'cat-bills',
          defaultWalletId: 'w-cash',
          frequency: 'monthly',
          dueDay: 5,
          anchorDate: '2026-12-05',
          mode: 'auto_deduct',
          isPaused: false,
          necessity: 'essential',
          tags: ['fixed'],
          note: null,
        },
      },
    ]);

    await devA.coordinator.triggerSync('manual');
    await devB.coordinator.triggerSync('launch');

    expect(await devB.db.wallets.count()).toBe(12);
    expect((await devB.db.wallets.get('w-cash'))?.name).toBe('মানিব্যাগ');

    // 2. Concurrent offline LWW edit on w-cash (A at 12:01:00, B at 12:01:00 -> B wins tie-break!)
    devA.setClock('2026-12-29T12:01:00.000Z');
    devB.setClock('2026-12-29T12:01:00.000Z');
    const walletA = await devA.db.wallets.get('w-cash');
    const walletB = await devB.db.wallets.get('w-cash');
    if (!walletA || !walletB) {
      throw new Error('Expected w-cash on both devices.');
    }
    await devA.outbox.putSyncedRecord('wallets', {
      ...walletA,
      name: 'মানিব্যাগ A',
    });
    await devB.outbox.putSyncedRecord('wallets', {
      ...walletB,
      name: 'মানিব্যাগ B',
    });

    // 3. Offline duplicate auto-deduct recurring (rule-wifi, 2026-12) on BOTH A and B!
    await devA.outbox.putSyncedRecordsBatch([
      {
        table: 'transactions',
        record: {
          id: 'tx-wifi-a',
          kind: 'expense',
          date: '2026-12-05',
          occurredAt: '2026-12-29T12:01:00.000Z',
          totalAmountPaisa: 100000,
          walletId: 'w-cash',
          targetWalletId: null,
          linkedParentTransactionId: null,
          subCategoryId: 'cat-bills',
          isSplit: false,
          necessity: 'essential',
          tags: ['wifi'],
          note: null,
          tuitionStudentId: null,
          recurringRuleId: 'rule-wifi',
          recurringCycleKey: '2026-12',
          sourceDebtEntryId: null,
        },
      },
      {
        table: 'recurringOccurrences',
        record: {
          id: 'occ-wifi-a',
          ruleId: 'rule-wifi',
          cycleKey: '2026-12',
          scheduledDate: '2026-12-05',
          status: 'paid',
          actualAmountPaisa: 100000,
          linkedTransactionId: 'tx-wifi-a',
        },
      },
    ]);

    await devB.outbox.putSyncedRecordsBatch([
      {
        table: 'transactions',
        record: {
          id: 'tx-wifi-b',
          kind: 'expense',
          date: '2026-12-05',
          occurredAt: '2026-12-29T12:01:00.000Z',
          totalAmountPaisa: 100000,
          walletId: 'w-cash',
          targetWalletId: null,
          linkedParentTransactionId: null,
          subCategoryId: 'cat-bills',
          isSplit: false,
          necessity: 'essential',
          tags: ['wifi'],
          note: null,
          tuitionStudentId: null,
          recurringRuleId: 'rule-wifi',
          recurringCycleKey: '2026-12',
          sourceDebtEntryId: null,
        },
      },
      {
        table: 'recurringOccurrences',
        record: {
          id: 'occ-wifi-b',
          ruleId: 'rule-wifi',
          cycleKey: '2026-12',
          scheduledDate: '2026-12-05',
          status: 'paid',
          actualAmountPaisa: 100000,
          linkedTransactionId: 'tx-wifi-b',
        },
      },
    ]);

    // 4. Device A pushes first (claims tx-wifi-a / occ-wifi-a), then B syncs (loses recurring dup, wins w-cash tie-break!), then A pulls
    await devA.coordinator.triggerSync('manual');
    await devB.coordinator.triggerSync('manual');
    await devA.coordinator.triggerSync('manual');

    expect((await devA.db.wallets.get('w-cash'))?.name).toBe('মানিব্যাগ B');
    expect((await devB.db.wallets.get('w-cash'))?.name).toBe('মানিব্যাগ B');
    expect(await devA.db.transactions.count()).toBe(1);
    expect(await devB.db.transactions.count()).toBe(1);
    expect(await devA.db.recurringOccurrences.count()).toBe(1);
    expect(await devB.db.recurringOccurrences.count()).toBe(1);
    expect((await devB.db.transactions.toArray())[0]?.id).toBe('tx-wifi-a');
    expect((await devB.db.recurringOccurrences.toArray())[0]?.id).toBe('occ-wifi-a');

    // 5. Offline soft-delete on Device A (12:02:00) propagates and never resurrects from stale edit on Device B (12:01:30)
    devA.setClock('2026-12-29T12:02:00.000Z');
    await devA.outbox.softDeleteSyncedRecord('wallets', 'w-extra-01');
    await devA.coordinator.triggerSync('manual');

    devB.setClock('2026-12-29T12:01:30.000Z');
    const extraB = await devB.db.wallets.get('w-extra-01');
    if (!extraB) {
      throw new Error('Expected w-extra-01 on Device B.');
    }
    await devB.outbox.putSyncedRecord('wallets', {
      ...extraB,
      name: 'Stale Resurrection Attempt',
    });
    await devB.coordinator.triggerSync('manual');
    expect((await devB.db.wallets.get('w-extra-01'))?.deletedAt).toBe('2026-12-29T12:02:00.000Z');

    // 6. Fresh empty Device C bootstraps complete history from cursor=0 across multiple shared-syncSeq pages!
    expect((await devC.outbox.readBootstrapState()).completed).toBe(false);
    await devC.coordinator.triggerSync('launch');
    expect((await devC.outbox.readBootstrapState()).completed).toBe(true);
    expect(await devC.db.categories.count()).toBe(2);
    expect(await devC.db.wallets.count()).toBe(12);
    expect((await devC.db.wallets.get('w-cash'))?.name).toBe('মানিব্যাগ B');
    expect((await devC.db.wallets.get('w-extra-01'))?.deletedAt).toBe('2026-12-29T12:02:00.000Z');
    expect(await devC.db.recurringRules.count()).toBe(1);
    expect(await devC.db.transactions.count()).toBe(1);
    expect(await devC.db.recurringOccurrences.count()).toBe(1);
    expect(devC.coordinator.getSnapshot().status).toBe('synced');
  });
});

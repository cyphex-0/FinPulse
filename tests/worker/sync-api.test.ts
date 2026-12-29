/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { SESSION_COOKIE_NAME } from '../../src/shared/auth';
import { SYNC_ENTITY_ORDER } from '../../src/shared/constants';
import {
  SYNC_MAX_HTTP_PUSH_RECORDS,
  encodePullToken,
  syncPullResponseSchema,
  syncPurgeResponseSchema,
  syncPushResponseSchema,
  type SyncPushRecord,
} from '../../src/shared/sync';
import { signSessionJwt } from '../../src/worker/auth/session';
import { SYNCED_TABLES } from '../../src/worker/db/schema';
import { createApp } from '../../src/worker/index';
import { SYNC_TABLE_REGISTRY } from '../../src/worker/sync/table-registry';

const TEST_ALLOWED_EMAIL = 'owner@example.invalid';
const TEST_CLIENT_ID = 'test-google-client-id.apps.example.invalid';
const TEST_SESSION_SECRET = 'synthetic-test-secret-key-at-least-32-bytes-0001';
const BASE_NOW = new Date('2026-12-29T12:00:00.000Z');
const BASE_NOW_ISO = BASE_NOW.toISOString();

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

async function mintCookie(now: Date = BASE_NOW): Promise<string> {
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

function baseEnvelope(id: string, deviceId = 'dev-a', updatedAt = BASE_NOW_ISO) {
  return {
    id,
    createdAt: updatedAt,
    updatedAt,
    deletedAt: null,
    deviceId,
    syncSeq: 0,
  };
}

function makeCategory(
  id: string,
  parentId: string | null,
  overrides?: Record<string, unknown>,
): SyncPushRecord {
  return {
    table: 'categories',
    record: {
      ...baseEnvelope(id),
      name: id,
      parentId,
      role: 'expense',
      icon: 'folder',
      color: '#64748b',
      sortOrder: 0,
      monthlyCapPaisa: null,
      pinToHome: false,
      isArchived: false,
      ...overrides,
    },
  };
}

function makeWallet(id: string, overrides?: Record<string, unknown>): SyncPushRecord {
  return {
    table: 'wallets',
    record: {
      ...baseEnvelope(id),
      name: id === 'w-cash' ? 'মানিব্যাগ' : id,
      icon: 'wallet',
      color: '#10b981',
      sortOrder: 0,
      isOnBudget: true,
      containerType: 'spending',
      isDefault: id === 'w-cash',
      openingBalancePaisa: 30000,
      openingEffectiveDate: '2026-12-01',
      isArchived: false,
      ...overrides,
    },
  };
}

describe('Worker /api/sync endpoints (real workerd D1)', () => {
  beforeAll(async () => {
    await applyD1Migrations(env.DB, getTestMigrations());
  });

  beforeEach(async () => {
    await resetTables();
  });

  it('fails closed with 401 when unauthenticated', async () => {
    const app = createApp({ now: () => BASE_NOW });
    const pushRes = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ records: [] }),
      },
      makeEnv(),
    );
    expect(pushRes.status).toBe(401);

    const pullRes = await app.request(
      'https://finpulse.example/api/sync/pull?sinceSeq=0',
      {},
      makeEnv(),
    );
    expect(pullRes.status).toBe(401);

    const purgeRes = await app.request(
      'https://finpulse.example/api/sync/purge',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ retentionDays: 30 }),
      },
      makeEnv(),
    );
    expect(purgeRes.status).toBe(401);
  });

  it('accepts shuffled parent-before-child batch (Category -> Sub -> Split Tx + Transfer + linked Fee) with zero FK violations', async () => {
    const app = createApp({ now: () => BASE_NOW });
    const cookie = await mintCookie();

    // Intentionally push children strictly BEFORE parents!
    const shuffled: SyncPushRecord[] = [
      {
        table: 'transactionSplits',
        record: {
          ...baseEnvelope('split-2'),
          transactionId: 'tx-split',
          subCategoryId: 'cat-care',
          amountPaisa: 30000,
          necessity: 'want',
          tags: ['soap'],
          note: null,
        },
      },
      {
        table: 'transactionSplits',
        record: {
          ...baseEnvelope('split-1'),
          transactionId: 'tx-split',
          subCategoryId: 'cat-food',
          amountPaisa: 50000,
          necessity: 'essential',
          tags: [],
          note: null,
        },
      },
      {
        table: 'transactions',
        record: {
          ...baseEnvelope('tx-fee'),
          kind: 'expense',
          date: '2026-12-29',
          occurredAt: BASE_NOW_ISO,
          totalAmountPaisa: 1850,
          walletId: 'w-cash',
          targetWalletId: null,
          linkedParentTransactionId: 'tx-transfer',
          subCategoryId: 'cat-fees',
          isSplit: false,
          necessity: 'essential',
          tags: ['bkash-fee'],
          note: 'Cash-out fee',
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      },
      {
        table: 'transactions',
        record: {
          ...baseEnvelope('tx-transfer'),
          kind: 'transfer',
          date: '2026-12-29',
          occurredAt: BASE_NOW_ISO,
          totalAmountPaisa: 100000,
          walletId: 'w-cash',
          targetWalletId: 'w-bkash',
          linkedParentTransactionId: null,
          subCategoryId: null,
          isSplit: false,
          necessity: 'essential',
          tags: [],
          note: null,
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      },
      {
        table: 'transactions',
        record: {
          ...baseEnvelope('tx-split'),
          kind: 'expense',
          date: '2026-12-29',
          occurredAt: BASE_NOW_ISO,
          totalAmountPaisa: 80000,
          walletId: 'w-cash',
          targetWalletId: null,
          linkedParentTransactionId: null,
          subCategoryId: null,
          isSplit: true,
          necessity: 'essential',
          tags: ['supermarket'],
          note: 'Receipt',
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      },
      makeCategory('cat-food', 'cat-general'),
      makeCategory('cat-care', 'cat-general'),
      makeCategory('cat-fees', 'cat-general'),
      makeCategory('cat-general', null),
      makeWallet('w-bkash'),
      makeWallet('w-cash'),
    ];

    const res = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ records: shuffled }),
      },
      makeEnv(),
    );

    expect(res.status).toBe(200);
    const parsed = syncPushResponseSchema.parse(await res.json());
    expect(parsed.currentSeq).toBe(1);
    expect(parsed.results).toHaveLength(shuffled.length);
    expect(parsed.results.every((r) => r.status === 'accepted')).toBe(true);

    // Retry identical batch -> idempotent, zero duplicate rows, zero sync_seq drift
    const retryRes = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ records: shuffled }),
      },
      makeEnv(),
    );
    expect(retryRes.status).toBe(200);
    const retryParsed = syncPushResponseSchema.parse(await retryRes.json());
    expect(retryParsed.currentSeq).toBe(1);
    expect(retryParsed.results.every((r) => r.status === 'accepted')).toBe(true);

    const walletRow = await env.DB.prepare('SELECT name, sync_seq FROM wallets WHERE id = ?1')
      .bind('w-cash')
      .first<{ name: string; sync_seq: number }>();
    expect(walletRow).toEqual({ name: 'মানিব্যাগ', sync_seq: 1 });
  });

  it('resolves LWW with deviceId tie-breaker, echoes stale loser, and clamps >+5m future clock skew', async () => {
    const app = createApp({ now: () => BASE_NOW });
    const cookie = await mintCookie();

    // Seed wallet from dev-a at 12:00:00Z (normalized to .000Z)
    await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          records: [
            makeWallet('w-1', {
              name: 'From A',
              deviceId: 'dev-a',
              updatedAt: '2026-12-29T12:00:00Z',
              createdAt: '2026-12-29T12:00:00Z',
            }),
          ],
        }),
      },
      makeEnv(),
    );

    // Tie on updatedAt: dev-b beats dev-a
    const tieRes = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          records: [
            makeWallet('w-1', {
              name: 'From B',
              deviceId: 'dev-b',
              updatedAt: '2026-12-29T12:00:00.000Z',
              createdAt: '2026-12-29T12:00:00Z',
            }),
          ],
        }),
      },
      makeEnv(),
    );
    const tieParsed = syncPushResponseSchema.parse(await tieRes.json());
    expect(tieParsed.results[0]?.status).toBe('accepted');
    expect(tieParsed.currentSeq).toBe(2);

    // Stale write from dev-a (same timestamp, lower deviceId) -> stale_conflict echoing From B
    const staleRes = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          records: [
            makeWallet('w-1', {
              name: 'Stale A',
              deviceId: 'dev-a',
              updatedAt: '2026-12-29T12:00:00Z',
              createdAt: '2026-12-29T12:00:00Z',
            }),
          ],
        }),
      },
      makeEnv(),
    );
    const staleParsed = syncPushResponseSchema.parse(await staleRes.json());
    expect(staleParsed.currentSeq).toBe(2);
    const staleOutcome = staleParsed.results[0];
    expect(staleOutcome?.status).toBe('stale_conflict');
    if (staleOutcome?.status === 'stale_conflict') {
      expect(staleOutcome.canonicalRecord.table).toBe('wallets');
      if (staleOutcome.canonicalRecord.table === 'wallets') {
        expect(staleOutcome.canonicalRecord.record.name).toBe('From B');
        expect(staleOutcome.canonicalRecord.record.deviceId).toBe('dev-b');
      }
    }

    // Future clock skew (+2 hours) -> clamped to BASE_NOW_ISO
    const skewRes = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          records: [
            makeWallet('w-skew', {
              name: 'Skewed',
              deviceId: 'dev-z',
              updatedAt: '2026-12-29T14:00:00.000Z',
              createdAt: '2026-12-29T14:00:00.000Z',
            }),
          ],
        }),
      },
      makeEnv(),
    );
    const skewParsed = syncPushResponseSchema.parse(await skewRes.json());
    const skewOutcome = skewParsed.results[0];
    expect(skewOutcome?.status).toBe('accepted');
    if (skewOutcome?.status === 'accepted') {
      expect(skewOutcome.wasClockClamped).toBe(true);
      expect(skewOutcome.appliedUpdatedAt).toBe(BASE_NOW_ISO);
      expect(skewOutcome.appliedCreatedAt).toBe(BASE_NOW_ISO);
    }
  });

  it('rejects duplicate (ruleId, cycleKey) and monthlyGoals.monthKey with unique_conflict echoing canonical record', async () => {
    const app = createApp({ now: () => BASE_NOW });
    const cookie = await mintCookie();

    const seedRes = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          records: [
            makeWallet('w-cash'),
            makeCategory('cat-general', null),
            makeCategory('cat-bills', 'cat-general'),
            {
              table: 'monthlyGoals',
              record: {
                ...baseEnvelope('mg-1', 'dev-a'),
                monthKey: '2026-12',
                baseSpendingLimitPaisa: 50000,
                savingsTargetPaisa: 300000,
                neutralizationMode: 'none',
                manualPartialNeutralizePaisa: null,
                reviewCompletedAt: null,
              },
            },
            {
              table: 'recurringRules',
              record: {
                ...baseEnvelope('rule-wifi', 'dev-a'),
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
                tags: [],
                note: null,
              },
            },
            {
              table: 'transactions',
              record: {
                ...baseEnvelope('tx-wifi-a', 'dev-a'),
                kind: 'expense',
                date: '2026-12-05',
                occurredAt: BASE_NOW_ISO,
                totalAmountPaisa: 100000,
                walletId: 'w-cash',
                targetWalletId: null,
                linkedParentTransactionId: null,
                subCategoryId: 'cat-bills',
                isSplit: false,
                necessity: 'essential',
                tags: [],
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
                ...baseEnvelope('occ-wifi-a', 'dev-a'),
                ruleId: 'rule-wifi',
                cycleKey: '2026-12',
                scheduledDate: '2026-12-05',
                status: 'paid',
                actualAmountPaisa: 100000,
                linkedTransactionId: 'tx-wifi-a',
              },
            },
          ],
        }),
      },
      makeEnv(),
    );
    expect(seedRes.status).toBe(200);
    expect(
      syncPushResponseSchema
        .parse(await seedRes.json())
        .results.every((r) => r.status === 'accepted'),
    ).toBe(true);

    // Device B pushes colliding records with NEW UUIDs and newer updatedAt -> first-writer-committed wins!
    const laterIso = '2026-12-29T12:01:00.000Z';
    const dupRes = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          records: [
            {
              table: 'monthlyGoals',
              record: {
                ...baseEnvelope('mg-2', 'dev-b', laterIso),
                monthKey: '2026-12',
                baseSpendingLimitPaisa: 90000,
                savingsTargetPaisa: null,
                neutralizationMode: 'none',
                manualPartialNeutralizePaisa: null,
                reviewCompletedAt: null,
              },
            },
            {
              table: 'transactions',
              record: {
                ...baseEnvelope('tx-wifi-b', 'dev-b', laterIso),
                kind: 'expense',
                date: '2026-12-05',
                occurredAt: laterIso,
                totalAmountPaisa: 100000,
                walletId: 'w-cash',
                targetWalletId: null,
                linkedParentTransactionId: null,
                subCategoryId: 'cat-bills',
                isSplit: false,
                necessity: 'essential',
                tags: [],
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
                ...baseEnvelope('occ-wifi-b', 'dev-b', laterIso),
                ruleId: 'rule-wifi',
                cycleKey: '2026-12',
                scheduledDate: '2026-12-05',
                status: 'paid',
                actualAmountPaisa: 100000,
                linkedTransactionId: 'tx-wifi-b',
              },
            },
          ],
        }),
      },
      makeEnv(),
    );
    expect(dupRes.status).toBe(200);
    const dupParsed = syncPushResponseSchema.parse(await dupRes.json());
    expect(dupParsed.results).toHaveLength(3);
    for (const r of dupParsed.results) {
      expect(r.status).toBe('unique_conflict');
    }
    const txConflict = dupParsed.results.find((r) => r.id === 'tx-wifi-b');
    expect(txConflict?.status === 'unique_conflict' && txConflict.canonicalRecord.record.id).toBe(
      'tx-wifi-a',
    );
    const occConflict = dupParsed.results.find((r) => r.id === 'occ-wifi-b');
    expect(occConflict?.status === 'unique_conflict' && occConflict.canonicalRecord.record.id).toBe(
      'occ-wifi-a',
    );

    const txCount = await env.DB.prepare('SELECT COUNT(*) AS c FROM transactions').first<{
      c: number;
    }>();
    const occCount = await env.DB.prepare('SELECT COUNT(*) AS c FROM recurring_occurrences').first<{
      c: number;
    }>();
    expect(txCount?.c).toBe(1);
    expect(occCount?.c).toBe(1);
  });

  it('isolates poison-pill FK/depth failures so valid sibling records in the same chunk commit cleanly', async () => {
    const app = createApp({ now: () => BASE_NOW });
    const cookie = await mintCookie();

    const batch: SyncPushRecord[] = [
      makeWallet('w-good-1'),
      makeCategory('cat-root', null),
      makeCategory('cat-sub', 'cat-root'),
      makeCategory('cat-too-deep', 'cat-sub'),
      {
        table: 'transactions',
        record: {
          ...baseEnvelope('tx-poison-fk'),
          kind: 'expense',
          date: '2026-12-29',
          occurredAt: BASE_NOW_ISO,
          totalAmountPaisa: 1000,
          walletId: 'wallet-missing-does-not-exist',
          targetWalletId: null,
          linkedParentTransactionId: null,
          subCategoryId: 'cat-sub',
          isSplit: false,
          necessity: 'essential',
          tags: [],
          note: null,
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      },
      makeWallet('w-good-2'),
    ];

    const res = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ records: batch }),
      },
      makeEnv(),
    );

    expect(res.status).toBe(200);
    const parsed = syncPushResponseSchema.parse(await res.json());
    const byId = new Map(parsed.results.map((r) => [r.id, r]));

    expect(byId.get('w-good-1')?.status).toBe('accepted');
    expect(byId.get('w-good-2')?.status).toBe('accepted');
    expect(byId.get('cat-root')?.status).toBe('accepted');
    expect(byId.get('cat-sub')?.status).toBe('accepted');

    const deep = byId.get('cat-too-deep');
    expect(deep?.status).toBe('rejected');
    if (deep?.status === 'rejected') {
      expect(deep.reason).toBe('category_depth_exceeded');
    }

    const poison = byId.get('tx-poison-fk');
    expect(poison?.status).toBe('rejected');
    if (poison?.status === 'rejected') {
      expect(poison.reason).toBe('fk_missing');
    }

    const walletCount = await env.DB.prepare('SELECT COUNT(*) AS c FROM wallets').first<{
      c: number;
    }>();
    expect(walletCount?.c).toBe(2);
  });

  it('paginates bulk multi-page pulls sharing one syncSeq with zero skipped rows and handles resetRequired & bad tokens', async () => {
    const app = createApp({ now: () => BASE_NOW });
    const cookie = await mintCookie();

    // Insert 25 wallets in a single push batch -> all share sync_seq = 1!
    const wallets: SyncPushRecord[] = Array.from({ length: 25 }, (_, i) =>
      makeWallet(`w-${String(i + 1).padStart(2, '0')}`, { sortOrder: i }),
    );
    const pushRes = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ records: wallets }),
      },
      makeEnv(),
    );
    const pushParsed = syncPushResponseSchema.parse(await pushRes.json());
    expect(pushParsed.currentSeq).toBe(1);

    // Pull with limit=7 across 4 pages -> must return all 25 unique wallets
    const collected: string[] = [];
    let token: string | null = null;
    let pages = 0;
    let snapshotSeq = -1;

    do {
      const qs =
        token !== null ? `token=${encodeURIComponent(token)}&limit=7` : 'sinceSeq=0&limit=7';
      const pullRes = await app.request(
        `https://finpulse.example/api/sync/pull?${qs}`,
        { headers: { Cookie: cookie } },
        makeEnv(),
      );
      expect(pullRes.status).toBe(200);
      const page = syncPullResponseSchema.parse(await pullRes.json());
      expect(page.resetRequired).toBe(false);
      if (snapshotSeq === -1) {
        snapshotSeq = page.snapshotSeq;
      } else {
        expect(page.snapshotSeq).toBe(snapshotSeq);
      }
      for (const item of page.changes) {
        collected.push(`${item.table}:${item.record.id}`);
      }
      token = page.hasMore ? page.nextToken : null;
      pages += 1;
    } while (token !== null && pages < 10);

    expect(snapshotSeq).toBe(1);
    expect(pages).toBe(4);
    expect(collected).toHaveLength(25);
    expect(new Set(collected).size).toBe(25);
    expect(collected[0]).toBe('wallets:w-01');
    expect(collected[24]).toBe('wallets:w-25');

    // Time Travel rollback safety: sinceSeq > current_seq
    const resetRes = await app.request(
      'https://finpulse.example/api/sync/pull?sinceSeq=99',
      { headers: { Cookie: cookie } },
      makeEnv(),
    );
    expect(resetRes.status).toBe(200);
    const resetParsed = syncPullResponseSchema.parse(await resetRes.json());
    expect(resetParsed.resetRequired).toBe(true);
    expect(resetParsed.snapshotSeq).toBe(1);
    expect(resetParsed.changes).toHaveLength(0);

    // Tampered token -> 400
    const badTokenRes = await app.request(
      'https://finpulse.example/api/sync/pull?token=corrupted_token_value',
      { headers: { Cookie: cookie } },
      makeEnv(),
    );
    expect(badTokenRes.status).toBe(400);
  });

  it('uses idx_<table>_sync_seq_id on BOTH first-page and continuation pull SQL (zero full-table scan)', async () => {
    const firstPlan = await env.DB.prepare(
      'EXPLAIN QUERY PLAN SELECT * FROM transactions WHERE sync_seq > ?1 AND sync_seq <= ?2 ORDER BY sync_seq ASC, id ASC LIMIT ?3',
    )
      .bind(0, 100, 50)
      .all<{ detail: string }>();
    const firstDetails = firstPlan.results.map((r) => r.detail).join(' | ');
    expect(firstDetails).toContain('idx_transactions_sync_seq_id');
    expect(firstDetails).not.toContain('SCAN transactions');

    // Continuation page omits redundant sync_seq > ?1 predicate
    const contPlan = await env.DB.prepare(
      'EXPLAIN QUERY PLAN SELECT * FROM transactions WHERE (sync_seq, id) > (?1, ?2) AND sync_seq <= ?3 ORDER BY sync_seq ASC, id ASC LIMIT ?4',
    )
      .bind(1, 'tx-10', 100, 50)
      .all<{ detail: string }>();
    const contDetails = contPlan.results.map((r) => r.detail).join(' | ');
    expect(contDetails).toContain('idx_transactions_sync_seq_id');
    expect(contDetails).not.toContain('SCAN transactions');
  });

  it('purges 30-day+ tombstones child-before-parent with zero FK violations while preserving recent & referenced rows', async () => {
    const app = createApp({ now: () => BASE_NOW });
    const cookie = await mintCookie();

    const oldIso = '2026-11-20T00:00:00.000Z'; // 39 days ago (> 30d)
    const recentIso = '2026-12-20T00:00:00.000Z'; // 9 days ago (< 30d)

    const records: SyncPushRecord[] = [
      makeWallet('w-old', { deletedAt: oldIso, updatedAt: oldIso, createdAt: oldIso }),
      makeWallet('w-kept', { deletedAt: oldIso, updatedAt: oldIso, createdAt: oldIso }),
      makeCategory('cat-p-old', null, { deletedAt: oldIso, updatedAt: oldIso, createdAt: oldIso }),
      makeCategory('cat-s-old', 'cat-p-old', {
        deletedAt: oldIso,
        updatedAt: oldIso,
        createdAt: oldIso,
      }),
      {
        table: 'transactions',
        record: {
          ...baseEnvelope('tx-transfer-old', 'dev-a', oldIso),
          deletedAt: oldIso,
          kind: 'transfer',
          date: '2026-11-15',
          occurredAt: oldIso,
          totalAmountPaisa: 50000,
          walletId: 'w-old',
          targetWalletId: 'w-kept',
          linkedParentTransactionId: null,
          subCategoryId: null,
          isSplit: false,
          necessity: 'essential',
          tags: [],
          note: null,
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      },
      {
        table: 'transactions',
        record: {
          ...baseEnvelope('tx-fee-old', 'dev-a', oldIso),
          deletedAt: oldIso,
          kind: 'expense',
          date: '2026-11-15',
          occurredAt: oldIso,
          totalAmountPaisa: 1000,
          walletId: 'w-old',
          targetWalletId: null,
          linkedParentTransactionId: 'tx-transfer-old',
          subCategoryId: 'cat-s-old',
          isSplit: false,
          necessity: 'essential',
          tags: [],
          note: null,
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      },
      // Recent (< 30d) transaction referencing w-kept -> w-kept MUST NOT be purged!
      {
        table: 'transactions',
        record: {
          ...baseEnvelope('tx-recent', 'dev-a', recentIso),
          deletedAt: recentIso,
          kind: 'expense',
          date: '2026-12-19',
          occurredAt: recentIso,
          totalAmountPaisa: 2000,
          walletId: 'w-kept',
          targetWalletId: null,
          linkedParentTransactionId: null,
          subCategoryId: 'cat-s-old',
          isSplit: false,
          necessity: 'essential',
          tags: [],
          note: null,
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      },
    ];

    const pushRes = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ records }),
      },
      makeEnv(),
    );
    expect(pushRes.status).toBe(200);
    expect(
      syncPushResponseSchema
        .parse(await pushRes.json())
        .results.every((r) => r.status === 'accepted'),
    ).toBe(true);

    // Reject retentionDays < 30
    const badPurge = await app.request(
      'https://finpulse.example/api/sync/purge',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ retentionDays: 10 }),
      },
      makeEnv(),
    );
    expect(badPurge.status).toBe(400);

    const purgeRes = await app.request(
      'https://finpulse.example/api/sync/purge',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ retentionDays: 30 }),
      },
      makeEnv(),
    );
    expect(purgeRes.status).toBe(200);
    const purged = syncPurgeResponseSchema.parse(await purgeRes.json());
    // Purged: tx-fee-old, tx-transfer-old, w-old (cat-s-old kept because tx-recent refs it; cat-p-old kept because cat-s-old refs it; w-kept kept because tx-recent refs it)
    expect(purged.purgedTotal).toBe(3);

    const remainingTxs = await env.DB.prepare('SELECT id FROM transactions').all<{ id: string }>();
    expect(remainingTxs.results.map((r) => r.id)).toEqual(['tx-recent']);

    const remainingWallets = await env.DB.prepare('SELECT id FROM wallets').all<{ id: string }>();
    expect(remainingWallets.results.map((r) => r.id)).toEqual(['w-kept']);

    const remainingCats = await env.DB.prepare('SELECT id FROM categories ORDER BY id').all<{
      id: string;
    }>();
    expect(remainingCats.results.map((r) => r.id)).toEqual(['cat-p-old', 'cat-s-old']);

    expect(SYNC_ENTITY_ORDER).toHaveLength(14);
  });

  it('keeps SYNC_TABLE_REGISTRY in exact 1-to-1 parity with Drizzle SYNCED_TABLES', () => {
    for (const entity of SYNC_ENTITY_ORDER) {
      const drizzleConfig = getTableConfig(SYNCED_TABLES[entity]);
      const meta = SYNC_TABLE_REGISTRY[entity];
      expect(meta.sqlTable).toBe(drizzleConfig.name);

      const expectedCols = drizzleConfig.columns.map((c) => c.name).sort();
      const actualCols = [...meta.columns.map((c) => c.sqlCol), 'sync_seq'].sort();
      expect(actualCols).toEqual(expectedCols);
    }
  });

  it('prevents phantom in-batch unique_conflict, blocks category reparent depth-3 & stale poisoning, and handles >49 chunking + >196 400 + duplicate IDs', async () => {
    const app = createApp({ now: () => BASE_NOW });
    const cookie = await mintCookie();

    // Seed root + sub + wallet + rule
    await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          records: [
            makeWallet('w-valid'),
            makeCategory('cat-root-1', null),
            makeCategory('cat-root-2', null),
            makeCategory('cat-child-1', 'cat-root-1'),
            {
              table: 'recurringRules',
              record: {
                ...baseEnvelope('rule-1'),
                title: 'Rent',
                amountPaisa: 500000,
                subCategoryId: 'cat-child-1',
                defaultWalletId: 'w-valid',
                frequency: 'monthly',
                dueDay: 1,
                anchorDate: '2026-12-01',
                mode: 'auto_deduct',
                isPaused: false,
                necessity: 'essential',
                tags: [],
                note: null,
              },
            },
          ],
        }),
      },
      makeEnv(),
    );

    // 1. In-batch colliding tx-bad (missing FK) followed by tx-good (same rule+cycle) -> tx-good MUST commit!
    const collisionRes = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          records: [
            {
              table: 'transactions',
              record: {
                ...baseEnvelope('tx-bad-owner'),
                kind: 'expense',
                date: '2026-12-01',
                occurredAt: BASE_NOW_ISO,
                totalAmountPaisa: 500000,
                walletId: 'wallet-missing-owner',
                targetWalletId: null,
                linkedParentTransactionId: null,
                subCategoryId: 'cat-child-1',
                isSplit: false,
                necessity: 'essential',
                tags: [],
                note: null,
                tuitionStudentId: null,
                recurringRuleId: 'rule-1',
                recurringCycleKey: '2026-12',
                sourceDebtEntryId: null,
              },
            },
            {
              table: 'transactions',
              record: {
                ...baseEnvelope('tx-good-deferred'),
                kind: 'expense',
                date: '2026-12-01',
                occurredAt: BASE_NOW_ISO,
                totalAmountPaisa: 500000,
                walletId: 'w-valid',
                targetWalletId: null,
                linkedParentTransactionId: null,
                subCategoryId: 'cat-child-1',
                isSplit: false,
                necessity: 'essential',
                tags: [],
                note: null,
                tuitionStudentId: null,
                recurringRuleId: 'rule-1',
                recurringCycleKey: '2026-12',
                sourceDebtEntryId: null,
              },
            },
          ],
        }),
      },
      makeEnv(),
    );
    const collisionParsed = syncPushResponseSchema.parse(await collisionRes.json());
    expect(collisionParsed.results.find((r) => r.id === 'tx-bad-owner')?.status).toBe('rejected');
    expect(collisionParsed.results.find((r) => r.id === 'tx-good-deferred')?.status).toBe(
      'accepted',
    );

    // 2. Reparenting cat-root-1 (has child cat-child-1) under cat-root-2 -> category_depth_exceeded
    const reparentRes = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          records: [
            makeCategory('cat-root-1', 'cat-root-2', {
              updatedAt: '2026-12-29T12:01:00.000Z',
            }),
            // Stale update on cat-root-2 trying to nest under cat-child-1 must NOT poison new child
            makeCategory('cat-root-2', 'cat-child-1', {
              updatedAt: '2026-12-29T11:00:00.000Z',
            }),
            makeCategory('cat-valid-child-2', 'cat-root-2', {
              updatedAt: '2026-12-29T12:01:00.000Z',
            }),
          ],
        }),
      },
      makeEnv(),
    );
    const reparentParsed = syncPushResponseSchema.parse(await reparentRes.json());
    expect(reparentParsed.results.find((r) => r.id === 'cat-root-1')?.status).toBe('rejected');
    expect(reparentParsed.results.find((r) => r.id === 'cat-root-2')?.status).toBe(
      'stale_conflict',
    );
    expect(reparentParsed.results.find((r) => r.id === 'cat-valid-child-2')?.status).toBe(
      'accepted',
    );

    // 3. Push >49 records (60 wallets) across 2 server db.batch() chunks + duplicate ID returns stale_conflict
    const bulk60: SyncPushRecord[] = [
      ...Array.from({ length: 60 }, (_, i) => makeWallet(`w-bulk-${String(i)}`)),
      makeWallet('w-bulk-0', {
        name: 'Stale Duplicate',
        updatedAt: '2026-12-29T11:00:00.000Z',
      }),
    ];
    const bulkRes = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ records: bulk60 }),
      },
      makeEnv(),
    );
    const bulkParsed = syncPushResponseSchema.parse(await bulkRes.json());
    expect(bulkParsed.results).toHaveLength(61);
    expect(bulkParsed.results.filter((r) => r.status === 'accepted')).toHaveLength(60);
    expect(bulkParsed.results.filter((r) => r.status === 'stale_conflict')).toHaveLength(1);

    // 4. Reject > SYNC_MAX_HTTP_PUSH_RECORDS (196) with 400
    const tooMany = Array.from({ length: SYNC_MAX_HTTP_PUSH_RECORDS + 1 }, (_, i) =>
      makeWallet(`w-overflow-${String(i)}`),
    );
    const overflowRes = await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ records: tooMany }),
      },
      makeEnv(),
    );
    expect(overflowRes.status).toBe(400);

    // 5. Continuation token with snapshotSeq > currentSeq returns resetRequired: true
    const futureToken = encodePullToken({
      fromSeq: 0,
      snapshotSeq: 9999,
      tableIndex: 0,
      lastSeq: 1,
      lastId: 'w-valid',
    });
    const rollbackPull = await app.request(
      `https://finpulse.example/api/sync/pull?token=${encodeURIComponent(futureToken)}`,
      { headers: { Cookie: cookie } },
      makeEnv(),
    );
    const rollbackParsed = syncPullResponseSchema.parse(await rollbackPull.json());
    expect(rollbackParsed.resetRequired).toBe(true);
  });

  it('purges mutually-linked expired debt_entries <-> debt_movement transactions with zero deadlock while keeping recent pairs', async () => {
    const app = createApp({ now: () => BASE_NOW });
    const cookie = await mintCookie();
    const oldIso = '2026-11-20T00:00:00.000Z';
    const recentIso = '2026-12-20T00:00:00.000Z';

    await app.request(
      'https://finpulse.example/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          records: [
            makeWallet('w-old-d', { createdAt: oldIso, updatedAt: oldIso, deletedAt: oldIso }),
            makeWallet('w-rec-d', {
              createdAt: recentIso,
              updatedAt: recentIso,
              deletedAt: recentIso,
            }),
            {
              table: 'contacts',
              record: {
                ...baseEnvelope('c-old', 'dev-a', oldIso),
                deletedAt: oldIso,
                name: 'Old Contact',
                direction: 'receivable',
                dueDate: null,
                note: null,
                isArchived: false,
              },
            },
            {
              table: 'contacts',
              record: {
                ...baseEnvelope('c-rec', 'dev-a', recentIso),
                deletedAt: recentIso,
                name: 'Recent Contact',
                direction: 'receivable',
                dueDate: null,
                note: null,
                isArchived: false,
              },
            },
            {
              table: 'transactions',
              record: {
                ...baseEnvelope('tx-debt-old', 'dev-a', oldIso),
                deletedAt: oldIso,
                kind: 'debt_movement',
                date: '2026-11-15',
                occurredAt: oldIso,
                totalAmountPaisa: -50000,
                walletId: 'w-old-d',
                targetWalletId: null,
                linkedParentTransactionId: null,
                subCategoryId: null,
                isSplit: false,
                necessity: 'essential',
                tags: [],
                note: null,
                tuitionStudentId: null,
                recurringRuleId: null,
                recurringCycleKey: null,
                sourceDebtEntryId: 'debt-old',
              },
            },
            {
              table: 'transactions',
              record: {
                ...baseEnvelope('tx-debt-rec', 'dev-a', recentIso),
                deletedAt: recentIso,
                kind: 'debt_movement',
                date: '2026-12-19',
                occurredAt: recentIso,
                totalAmountPaisa: -20000,
                walletId: 'w-rec-d',
                targetWalletId: null,
                linkedParentTransactionId: null,
                subCategoryId: null,
                isSplit: false,
                necessity: 'essential',
                tags: [],
                note: null,
                tuitionStudentId: null,
                recurringRuleId: null,
                recurringCycleKey: null,
                sourceDebtEntryId: 'debt-rec',
              },
            },
            {
              table: 'debtEntries',
              record: {
                ...baseEnvelope('debt-old', 'dev-a', oldIso),
                deletedAt: oldIso,
                contactId: 'c-old',
                eventType: 'new_with_wallet',
                amountPaisa: 50000,
                date: '2026-11-15',
                walletId: 'w-old-d',
                linkedTransactionId: 'tx-debt-old',
                countsTowardMonthlySavings: null,
                note: null,
              },
            },
            {
              table: 'debtEntries',
              record: {
                ...baseEnvelope('debt-rec', 'dev-a', recentIso),
                deletedAt: recentIso,
                contactId: 'c-rec',
                eventType: 'new_with_wallet',
                amountPaisa: 20000,
                date: '2026-12-19',
                walletId: 'w-rec-d',
                linkedTransactionId: 'tx-debt-rec',
                countsTowardMonthlySavings: null,
                note: null,
              },
            },
          ],
        }),
      },
      makeEnv(),
    );

    const purgeRes = await app.request(
      'https://finpulse.example/api/sync/purge',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ retentionDays: 30 }),
      },
      makeEnv(),
    );
    const parsed = syncPurgeResponseSchema.parse(await purgeRes.json());
    // All 4 expired rows purged: debt-old, tx-debt-old, c-old, w-old-d!
    expect(parsed.purgedTotal).toBe(4);
    expect((await env.DB.prepare('SELECT id FROM debt_entries').all()).results).toEqual([
      { id: 'debt-rec' },
    ]);
    expect((await env.DB.prepare('SELECT id FROM transactions').all()).results).toEqual([
      { id: 'tx-debt-rec' },
    ]);
    expect((await env.DB.prepare('SELECT id FROM contacts').all()).results).toEqual([
      { id: 'c-rec' },
    ]);
    expect((await env.DB.prepare('SELECT id FROM wallets').all()).results).toEqual([
      { id: 'w-rec-d' },
    ]);
  });
});

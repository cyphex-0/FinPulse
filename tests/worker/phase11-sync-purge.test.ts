/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/worker';
import { SESSION_COOKIE_NAME } from '../../src/shared/auth';
import { signSessionJwt } from '../../src/worker/auth/session';
import { SYNC_ENTITY_ORDER } from '../../src/shared/constants';
import {
  createDefaultPreferences,
  createStarterCategories,
  createStarterWallets,
} from '../../src/shared/seeds';
import type { SyncPushRecord } from '../../src/shared/sync';

const TEST_ENV_OVERRIDES = {
  ALLOWED_EMAIL: 'owner@example.test',
  GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
  SESSION_JWT_SECRET: 'super-secret-phase11-jwt-signing-key-32bytes-min!',
};

async function makeAuthCookie(now: Date): Promise<string> {
  const jwt = await signSessionJwt(
    {
      sub: 'google-sub-1',
      email: TEST_ENV_OVERRIDES.ALLOWED_EMAIL,
      displayName: 'Owner',
      pictureUrl: null,
    },
    new TextEncoder().encode(TEST_ENV_OVERRIDES.SESSION_JWT_SECRET),
    now,
  );
  return `${SESSION_COOKIE_NAME}=${jwt}`;
}

async function resetDb(): Promise<void> {
  const reverseOrder = [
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
  await env.DB.prepare('PRAGMA defer_foreign_keys = ON').run();
  for (const table of reverseOrder) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
  await env.DB.prepare(
    `UPDATE sync_state SET current_seq = 0, updated_at = '1970-01-01T00:00:00.000Z' WHERE id = 1`,
  ).run();
}

describe('Phase 11 Worker purge-items & Full Replace sync (Seam 6)', () => {
  beforeAll(async () => {
    const migrations = (env as unknown as { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
    await applyD1Migrations(env.DB, migrations);
  });

  beforeEach(async () => {
    await resetDb();
  });

  it('rejects unauthenticated (401) and cross-origin (403) purge-items requests', async () => {
    const now = new Date('2026-12-30T04:00:00.000Z');
    const app = createApp({ now: () => now });
    const bindings = { ...env, ...TEST_ENV_OVERRIDES };

    const unauth = await app.request(
      'https://finpulse.test/api/sync/purge-items',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ table: 'transactions', id: 'tx-1' }] }),
      },
      bindings,
    );
    expect(unauth.status).toBe(401);

    const cookie = await makeAuthCookie(now);
    const badOrigin = await app.request(
      'https://finpulse.test/api/sync/purge-items',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookie,
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({ items: [{ table: 'transactions', id: 'tx-1' }] }),
      },
      bindings,
    );
    expect(badOrigin.status).toBe(403);
  });

  it('refuses active rows and purges soft-deleted nested transfer/fee/split/debt pairs child-before-parent with zero FK errors', async () => {
    const now = new Date('2026-12-30T04:00:00.000Z');
    const nowIso = now.toISOString();
    const deletedIso = '2026-12-28T04:00:00.000Z'; // < 30 days ago (manual permanent delete!)
    const deviceId = 'device-worker-test';
    const app = createApp({ now: () => now });
    const bindings = { ...env, ...TEST_ENV_OVERRIDES };
    const cookie = await makeAuthCookie(now);

    const prefs = createDefaultPreferences({ deviceId, nowIso });
    const cats = createStarterCategories({ deviceId, nowIso });
    const wallets = createStarterWallets({ deviceId, nowIso });
    const cash = wallets[0];
    const bkash = wallets[1];
    const food = cats.find((c) => c.parentId !== null && c.name === 'Food');
    const fees = cats.find((c) => c.parentId !== null && c.name === 'Fees/Charges');
    if (!cash || !bkash || !food || !fees) {
      throw new Error('Missing starter fixture records.');
    }

    const records: SyncPushRecord[] = [
      { table: 'appPreferences', record: prefs },
      ...cats.map((record): SyncPushRecord => ({ table: 'categories', record })),
      ...wallets.map((record): SyncPushRecord => ({ table: 'wallets', record })),
      {
        table: 'contacts',
        record: {
          id: 'contact-1',
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
          deviceId,
          syncSeq: 0,
          name: 'Rahim',
          direction: 'receivable',
          dueDate: null,
          note: null,
          isArchived: false,
        },
      },
      // Active tx MUST survive purge-items even if requested!
      {
        table: 'transactions',
        record: {
          id: 'tx-active',
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
          deviceId,
          syncSeq: 0,
          kind: 'expense',
          date: '2026-12-28',
          occurredAt: nowIso,
          totalAmountPaisa: 5000,
          walletId: cash.id,
          targetWalletId: null,
          linkedParentTransactionId: null,
          subCategoryId: food.id,
          isSplit: false,
          necessity: 'essential',
          tags: [],
          note: 'Active expense',
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      },
      // Soft-deleted transfer + linked fee
      {
        table: 'transactions',
        record: {
          id: 'tx-transfer',
          createdAt: nowIso,
          updatedAt: deletedIso,
          deletedAt: deletedIso,
          deviceId,
          syncSeq: 0,
          kind: 'transfer',
          date: '2026-12-27',
          occurredAt: nowIso,
          totalAmountPaisa: 10000,
          walletId: cash.id,
          targetWalletId: bkash.id,
          linkedParentTransactionId: null,
          subCategoryId: null,
          isSplit: false,
          necessity: 'essential',
          tags: [],
          note: 'Transfer to bKash',
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      },
      {
        table: 'transactions',
        record: {
          id: 'tx-fee',
          createdAt: nowIso,
          updatedAt: deletedIso,
          deletedAt: deletedIso,
          deviceId,
          syncSeq: 0,
          kind: 'expense',
          date: '2026-12-27',
          occurredAt: nowIso,
          totalAmountPaisa: 1500,
          walletId: cash.id,
          targetWalletId: null,
          linkedParentTransactionId: 'tx-transfer',
          subCategoryId: fees.id,
          isSplit: false,
          necessity: 'essential',
          tags: [],
          note: 'Transfer fee',
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      },
      // Soft-deleted mutual debt pair (debt_entries <-> debt_movement)
      {
        table: 'transactions',
        record: {
          id: 'tx-debt',
          createdAt: nowIso,
          updatedAt: deletedIso,
          deletedAt: deletedIso,
          deviceId,
          syncSeq: 0,
          kind: 'debt_movement',
          date: '2026-12-26',
          occurredAt: nowIso,
          totalAmountPaisa: -20000,
          walletId: cash.id,
          targetWalletId: null,
          linkedParentTransactionId: null,
          subCategoryId: null,
          isSplit: false,
          necessity: 'essential',
          tags: [],
          note: 'Lent to Rahim',
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: 'debt-1',
        },
      },
      {
        table: 'debtEntries',
        record: {
          id: 'debt-1',
          createdAt: nowIso,
          updatedAt: deletedIso,
          deletedAt: deletedIso,
          deviceId,
          syncSeq: 0,
          contactId: 'contact-1',
          eventType: 'new_with_wallet',
          amountPaisa: 20000,
          date: '2026-12-26',
          walletId: cash.id,
          linkedTransactionId: 'tx-debt',
          countsTowardMonthlySavings: null,
          note: 'Loan',
        },
      },
    ];

    const pushRes = await app.request(
      'https://finpulse.test/api/sync/push',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ records }),
      },
      bindings,
    );
    expect(pushRes.status).toBe(200);

    // Purge active + soft-deleted transfer/fee + soft-deleted mutual debt pair
    const purgeRes = await app.request(
      'https://finpulse.test/api/sync/purge-items',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          items: [
            { table: 'transactions', id: 'tx-active' },
            { table: 'transactions', id: 'tx-transfer' },
            { table: 'transactions', id: 'tx-fee' },
            { table: 'transactions', id: 'tx-debt' },
            { table: 'debtEntries', id: 'debt-1' },
          ],
        }),
      },
      bindings,
    );
    expect(purgeRes.status).toBe(200);
    const body = await purgeRes.json<{
      purgedTotal: number;
      purgedByTable: Record<string, number>;
    }>();
    expect(body.purgedTotal).toBe(4);
    expect(body.purgedByTable['transactions']).toBe(3);
    expect(body.purgedByTable['debtEntries']).toBe(1);

    // Active row survives; deleted pairs are gone!
    const remaining = await env.DB.prepare('SELECT id FROM transactions').all<{ id: string }>();
    expect(remaining.results.map((r) => r.id)).toEqual(['tx-active']);
    const debts = await env.DB.prepare('SELECT id FROM debt_entries').all<{ id: string }>();
    expect(debts.results).toHaveLength(0);
    expect(SYNC_ENTITY_ORDER).toHaveLength(14);
  });
});

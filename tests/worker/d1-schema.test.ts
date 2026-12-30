/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq, gt, asc } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from '../../src/worker/db/schema';

function getTestMigrations(): D1Migration[] {
  const candidate: unknown = Reflect.get(env, 'TEST_MIGRATIONS');
  if (!Array.isArray(candidate)) {
    throw new Error('TEST_MIGRATIONS binding is missing in worker test environment.');
  }
  return candidate as D1Migration[];
}

describe('D1 Drizzle schema & migrations (workerd)', () => {
  beforeAll(async () => {
    await applyD1Migrations(env.DB, getTestMigrations());
  });

  it('initializes singleton sync_state row (id=1, current_seq=0) and enforces CHECK constraints', async () => {
    const row = await env.DB.prepare('SELECT id, current_seq FROM sync_state WHERE id = 1').first<{
      id: number;
      current_seq: number;
    }>();
    expect(row).toEqual({ id: 1, current_seq: 0 });

    await expect(
      env.DB.prepare(
        "INSERT INTO sync_state (id, current_seq, updated_at) VALUES (2, 0, '2026-12-29T00:00:00.000Z')",
      ).run(),
    ).rejects.toThrow();

    await expect(
      env.DB.prepare('UPDATE sync_state SET current_seq = -1 WHERE id = 1').run(),
    ).rejects.toThrow();

    await expect(
      env.DB.prepare(
        `INSERT INTO drive_credentials (
          id, encrypted_refresh_token, encryption_iv, key_version, scope, created_at, updated_at
        ) VALUES (2, 'cipher', 'iv', 1, 'drive.file', '2026-12-29T00:00:00.000Z', '2026-12-29T00:00:00.000Z')`,
      ).run(),
    ).rejects.toThrow();
  });

  it('round-trips Bengali UTF-8, JSON arrays, and booleans via Drizzle ORM and enforces unique constraints', async () => {
    const db = drizzle(env.DB, { schema });
    const now = '2026-12-29T16:00:00.000Z';

    await db.insert(schema.wallets).values({
      id: 'w-cash',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      deviceId: 'dev-1',
      syncSeq: 1,
      name: 'মানিব্যাগ',
      icon: 'wallet',
      color: '#10b981',
      sortOrder: 0,
      isOnBudget: true,
      containerType: 'spending',
      isDefault: true,
      openingBalancePaisa: 30000,
      openingEffectiveDate: '2026-12-01',
      isArchived: false,
    });

    await db.insert(schema.categories).values([
      {
        id: 'cat-parent',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-1',
        syncSeq: 1,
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
      {
        id: 'cat-transport',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-1',
        syncSeq: 1,
        name: 'Transport',
        parentId: 'cat-parent',
        role: 'expense',
        icon: 'bus',
        color: '#3b82f6',
        sortOrder: 1,
        monthlyCapPaisa: 200000,
        pinToHome: true,
        isArchived: false,
      },
    ]);

    const loadedWallet = await db
      .select()
      .from(schema.wallets)
      .where(eq(schema.wallets.id, 'w-cash'))
      .get();
    expect(loadedWallet?.name).toBe('মানিব্যাগ');
    expect(loadedWallet?.isOnBudget).toBe(true);
    expect(loadedWallet?.openingBalancePaisa).toBe(30000);

    // Recurring rule + unique (rule_id, cycle_key) on occurrences
    await db.insert(schema.recurringRules).values({
      id: 'rule-wifi',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      deviceId: 'dev-1',
      syncSeq: 2,
      title: 'Wi-Fi',
      amountPaisa: 100000,
      subCategoryId: 'cat-transport',
      defaultWalletId: 'w-cash',
      frequency: 'monthly',
      dueDay: 5,
      anchorDate: '2026-12-05',
      mode: 'auto_deduct',
      isPaused: false,
      necessity: 'essential',
      tags: ['home', 'fixed'],
      note: null,
    });

    await db.insert(schema.recurringOccurrences).values({
      id: 'occ-1',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      deviceId: 'dev-1',
      syncSeq: 2,
      ruleId: 'rule-wifi',
      cycleKey: '2026-12',
      scheduledDate: '2026-12-05',
      status: 'pending',
      actualAmountPaisa: null,
      linkedTransactionId: null,
    });

    await expect(
      db.insert(schema.recurringOccurrences).values({
        id: 'occ-dup',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-2',
        syncSeq: 3,
        ruleId: 'rule-wifi',
        cycleKey: '2026-12',
        scheduledDate: '2026-12-05',
        status: 'pending',
        actualAmountPaisa: null,
        linkedTransactionId: null,
      }),
    ).rejects.toThrow();

    // Unique partial index on transactions(recurring_rule_id, recurring_cycle_key):
    // Multiple non-recurring (NULL) rows must succeed, while duplicate non-null pair must fail.
    await db.insert(schema.transactions).values([
      {
        id: 'tx-normal-1',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-1',
        syncSeq: 3,
        kind: 'expense',
        date: '2026-12-29',
        occurredAt: now,
        totalAmountPaisa: 3000,
        walletId: 'w-cash',
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: 'cat-transport',
        isSplit: false,
        necessity: 'essential',
        tags: ['rickshaw'],
        note: null,
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
      {
        id: 'tx-normal-2',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-1',
        syncSeq: 3,
        kind: 'debt_movement',
        date: '2026-12-29',
        occurredAt: now,
        totalAmountPaisa: -50000,
        walletId: 'w-cash',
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
      {
        id: 'tx-rec-1',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-1',
        syncSeq: 4,
        kind: 'expense',
        date: '2026-12-05',
        occurredAt: now,
        totalAmountPaisa: 100000,
        walletId: 'w-cash',
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: 'cat-transport',
        isSplit: false,
        necessity: 'essential',
        tags: ['wifi'],
        note: null,
        tuitionStudentId: null,
        recurringRuleId: 'rule-wifi',
        recurringCycleKey: '2026-12',
        sourceDebtEntryId: null,
      },
    ]);

    await expect(
      db.insert(schema.transactions).values({
        id: 'tx-rec-dup',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-2',
        syncSeq: 5,
        kind: 'expense',
        date: '2026-12-05',
        occurredAt: now,
        totalAmountPaisa: 100000,
        walletId: 'w-cash',
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: 'cat-transport',
        isSplit: false,
        necessity: 'essential',
        tags: [],
        note: null,
        tuitionStudentId: null,
        recurringRuleId: 'rule-wifi',
        recurringCycleKey: '2026-12',
        sourceDebtEntryId: null,
      }),
    ).rejects.toThrow();

    // Unique month_key on monthly_goals
    await db.insert(schema.monthlyGoals).values({
      id: 'goal-1',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      deviceId: 'dev-1',
      syncSeq: 5,
      monthKey: '2026-12',
      baseSpendingLimitPaisa: 50000,
      savingsTargetPaisa: 300000,
      neutralizationMode: 'none',
      manualPartialNeutralizePaisa: null,
      reviewCompletedAt: null,
    });
    await expect(
      db.insert(schema.monthlyGoals).values({
        id: 'goal-2',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-2',
        syncSeq: 6,
        monthKey: '2026-12',
        baseSpendingLimitPaisa: 60000,
        savingsTargetPaisa: null,
        neutralizationMode: 'none',
        manualPartialNeutralizePaisa: null,
        reviewCompletedAt: null,
      }),
    ).rejects.toThrow();

    const delta = await db
      .select()
      .from(schema.transactions)
      .where(gt(schema.transactions.syncSeq, 3))
      .orderBy(asc(schema.transactions.syncSeq), asc(schema.transactions.id))
      .all();
    expect(delta.map((t) => t.id)).toEqual(['tx-rec-1']);
  });

  it('uses the composite (sync_seq, id) index for incremental pull queries across all 14 synced tables', async () => {
    const syncedSqlTables = [
      'app_preferences',
      'categories',
      'wallets',
      'contacts',
      'tuition_students',
      'savings_goals',
      'monthly_goals',
      'recurring_rules',
      'transactions',
      'transaction_splits',
      'quick_templates',
      'recurring_occurrences',
      'debt_entries',
      'category_reallocations',
    ];

    for (const table of syncedSqlTables) {
      const firstPage = await env.DB.prepare(
        `EXPLAIN QUERY PLAN SELECT id FROM ${table} WHERE sync_seq > ?1 AND sync_seq <= ?2 ORDER BY sync_seq ASC, id ASC LIMIT ?3`,
      )
        .bind(0, 100, 50)
        .all<{ detail: string }>();
      const firstDetails = firstPage.results.map((r) => r.detail).join(' | ');
      expect(firstDetails, `${table} first-page pull`).toContain(`idx_${table}_sync_seq_id`);
      expect(firstDetails, `${table} first-page no scan`).not.toContain(`SCAN ${table}`);

      const contPage = await env.DB.prepare(
        `EXPLAIN QUERY PLAN SELECT id FROM ${table} WHERE (sync_seq, id) > (?1, ?2) AND sync_seq <= ?3 ORDER BY sync_seq ASC, id ASC LIMIT ?4`,
      )
        .bind(1, 'id-10', 100, 50)
        .all<{ detail: string }>();
      const contDetails = contPage.results.map((r) => r.detail).join(' | ');
      expect(contDetails, `${table} continuation pull`).toContain(`idx_${table}_sync_seq_id`);
      expect(contDetails, `${table} continuation no scan`).not.toContain(`SCAN ${table}`);
    }
  });
});

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createFinPulseDb,
  DEXIE_SCHEMA_VERSION,
  type FinPulseDatabase,
} from '../../src/client/db/index.ts';
import { createDefaultPreferences, createStarterWallets } from '../../src/shared/seeds.ts';

const openDbs: FinPulseDatabase[] = [];

function createTestDb(name: string): FinPulseDatabase {
  const db = createFinPulseDb(name, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  openDbs.push(db);
  return db;
}

afterEach(() => {
  while (openDbs.length > 0) {
    const db = openDbs.pop();
    if (db) {
      db.close();
    }
  }
});

describe('Dexie v4 mirrored local store', () => {
  it('opens all 14 synced tables plus device-local localState at schema version 1', async () => {
    const db = createTestDb('finpulse-open-test');
    await db.open();

    expect(DEXIE_SCHEMA_VERSION).toBe(1);
    const tableNames = db.tables.map((t) => t.name).sort();
    expect(tableNames).toEqual([
      'appPreferences',
      'categories',
      'categoryReallocations',
      'contacts',
      'debtEntries',
      'localState',
      'monthlyGoals',
      'quickTemplates',
      'recurringOccurrences',
      'recurringRules',
      'savingsGoals',
      'transactionSplits',
      'transactions',
      'tuitionStudents',
      'wallets',
    ]);
  });

  it('supports active-row queries via single-column indexes (no deletedAt compound trap)', async () => {
    const db = createTestDb('finpulse-query-test');
    await db.open();

    const now = '2026-12-29T16:00:00.000Z';
    const ctx = {
      deviceId: 'dev-a',
      nowIso: now,
      idFactory: (() => {
        let i = 0;
        return () => `id-${String(++i)}`;
      })(),
    };

    const prefs = createDefaultPreferences(ctx);
    const wallets = createStarterWallets(ctx, { openingEffectiveDate: '2026-12-01' });
    await db.appPreferences.put(prefs);
    await db.wallets.bulkPut(wallets);

    const cashWallet = wallets[0];
    if (!cashWallet) {
      throw new Error('Expected starter cash wallet.');
    }
    await db.transactions.bulkPut([
      {
        id: 'tx-active-1',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-a',
        syncSeq: 1,
        kind: 'expense',
        date: '2026-12-29',
        occurredAt: now,
        totalAmountPaisa: 3000,
        walletId: cashWallet.id,
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: 'sub-transport',
        isSplit: false,
        necessity: 'essential',
        tags: ['rickshaw'],
        note: 'Ride 1',
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
      {
        id: 'tx-active-2',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-a',
        syncSeq: 2,
        kind: 'debt_movement',
        date: '2026-12-29',
        occurredAt: now,
        totalAmountPaisa: -50000,
        walletId: cashWallet.id,
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: null,
        isSplit: false,
        necessity: 'essential',
        tags: [],
        note: 'Loan out',
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: 'debt-1',
      },
      {
        id: 'tx-trash-1',
        createdAt: now,
        updatedAt: now,
        deletedAt: '2026-12-29T17:00:00.000Z',
        deviceId: 'dev-a',
        syncSeq: 3,
        kind: 'expense',
        date: '2026-12-29',
        occurredAt: now,
        totalAmountPaisa: 1500,
        walletId: cashWallet.id,
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: 'sub-food',
        isSplit: false,
        necessity: 'want',
        tags: ['tea'],
        note: 'Deleted tea',
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
    ]);

    // Single-column index returns active AND trashed rows; filtering deletedAt === null finds active rows!
    const activeByDate = await db.transactions
      .where('date')
      .equals('2026-12-29')
      .filter((tx) => tx.deletedAt === null)
      .toArray();
    expect(activeByDate.map((t) => t.id).sort()).toEqual(['tx-active-1', 'tx-active-2']);

    // Standalone deletedAt index acts as a partial index strictly for soft-deleted Trash rows
    const trashed = await db.transactions.where('deletedAt').above('').toArray();
    expect(trashed.map((t) => t.id)).toEqual(['tx-trash-1']);

    // [syncSeq+id] range scan returns every row (including active rows with deletedAt: null)
    const pulled = await db.transactions
      .where('[syncSeq+id]')
      .between([1, ''], [2, '\uffff'], true, true)
      .toArray();
    expect(pulled.map((t) => t.id)).toEqual(['tx-active-1', 'tx-active-2']);

    // Confirm Bengali UTF-8 survives round-trip
    expect((await db.wallets.get(cashWallet.id))?.name).toBe('মানিব্যাগ');

    // Device-local state CRUD
    await db.localState.put({ key: 'lastSyncedSeq', value: 3, updatedAt: now });
    expect((await db.localState.get('lastSyncedSeq'))?.value).toBe(3);
  });

  it('enforces uniqueness on monthlyGoals.monthKey, recurringOccurrences [ruleId+cycleKey], and non-null transactions [recurringRuleId+recurringCycleKey]', async () => {
    const db = createTestDb('finpulse-unique-test');
    await db.open();
    const now = '2026-12-29T16:00:00.000Z';

    await db.monthlyGoals.add({
      id: 'mg-1',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      deviceId: 'dev-a',
      syncSeq: 0,
      monthKey: '2026-12',
      baseSpendingLimitPaisa: 50000,
      savingsTargetPaisa: 300000,
      neutralizationMode: 'none',
      manualPartialNeutralizePaisa: null,
      reviewCompletedAt: null,
    });
    await expect(
      db.monthlyGoals.add({
        id: 'mg-2',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-b',
        syncSeq: 0,
        monthKey: '2026-12',
        baseSpendingLimitPaisa: 60000,
        savingsTargetPaisa: null,
        neutralizationMode: 'none',
        manualPartialNeutralizePaisa: null,
        reviewCompletedAt: null,
      }),
    ).rejects.toThrow();

    await db.recurringOccurrences.add({
      id: 'occ-1',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      deviceId: 'dev-a',
      syncSeq: 0,
      ruleId: 'rule-1',
      cycleKey: '2026-12-09',
      scheduledDate: '2026-12-09',
      status: 'pending',
      actualAmountPaisa: null,
      linkedTransactionId: null,
    });
    await expect(
      db.recurringOccurrences.add({
        id: 'occ-2',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-b',
        syncSeq: 0,
        ruleId: 'rule-1',
        cycleKey: '2026-12-09',
        scheduledDate: '2026-12-09',
        status: 'pending',
        actualAmountPaisa: null,
        linkedTransactionId: null,
      }),
    ).rejects.toThrow();

    // Multiple non-recurring transactions with null [recurringRuleId, recurringCycleKey] MUST succeed
    await db.transactions.bulkAdd([
      {
        id: 'tx-null-1',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-a',
        syncSeq: 0,
        kind: 'expense',
        date: '2026-12-29',
        occurredAt: now,
        totalAmountPaisa: 2000,
        walletId: 'w-1',
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: 'c-1',
        isSplit: false,
        necessity: 'essential',
        tags: [],
        note: null,
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
      {
        id: 'tx-null-2',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-a',
        syncSeq: 0,
        kind: 'expense',
        date: '2026-12-29',
        occurredAt: now,
        totalAmountPaisa: 3000,
        walletId: 'w-1',
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: 'c-1',
        isSplit: false,
        necessity: 'essential',
        tags: [],
        note: null,
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
    ]);
    expect(await db.transactions.count()).toBe(2);

    // Duplicate non-null recurring pair MUST fail with ConstraintError
    await db.transactions.add({
      id: 'tx-rec-1',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      deviceId: 'dev-a',
      syncSeq: 0,
      kind: 'expense',
      date: '2026-12-09',
      occurredAt: now,
      totalAmountPaisa: 100000,
      walletId: 'w-1',
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: 'c-1',
      isSplit: false,
      necessity: 'essential',
      tags: [],
      note: null,
      tuitionStudentId: null,
      recurringRuleId: 'rule-1',
      recurringCycleKey: '2026-12-09',
      sourceDebtEntryId: null,
    });
    await expect(
      db.transactions.add({
        id: 'tx-rec-dup',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        deviceId: 'dev-b',
        syncSeq: 0,
        kind: 'expense',
        date: '2026-12-09',
        occurredAt: now,
        totalAmountPaisa: 100000,
        walletId: 'w-1',
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: 'c-1',
        isSplit: false,
        necessity: 'essential',
        tags: [],
        note: null,
        tuitionStudentId: null,
        recurringRuleId: 'rule-1',
        recurringCycleKey: '2026-12-09',
        sourceDebtEntryId: null,
      }),
    ).rejects.toThrow();
  });
});

import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountingSnapshot } from '../../src/shared/accounting/types';
import {
  createDefaultPreferences,
  createStarterCategories,
  createStarterWallets,
} from '../../src/shared/seeds';
import type { SyncPurgeItemsRequest, SyncPushRecord, SyncPushRequest } from '../../src/shared/sync';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db';
import { LOCAL_STATE_KEYS } from '../../src/client/storage/local-state';
import { readPendingCloudPurgeQueue } from '../../src/client/storage/pending-purge-queue';
import type { SyncApiClient } from '../../src/client/sync/api-types';
import { createSyncOutbox, makeDirtyKey } from '../../src/client/sync/outbox';
import {
  computeTrashDaysRemaining,
  groupTrashEntries,
  permanentlyDeleteTrashRefs,
  restoreTrashGroup,
  runAutoPurgeSweep,
} from '../../src/client/features/trash/trash-service';

const openDbs: FinPulseDatabase[] = [];

function makeDb(name: string): FinPulseDatabase {
  const db = createFinPulseDb(`finpulse-trash-test-${name}-${crypto.randomUUID()}`);
  openDbs.push(db);
  return db;
}

afterEach(async () => {
  while (openDbs.length > 0) {
    const db = openDbs.pop();
    if (db) {
      db.close();
      await db.delete();
    }
  }
});

async function loadSnapshot(db: FinPulseDatabase): Promise<AccountingSnapshot> {
  const [
    wallets,
    categories,
    transactions,
    transactionSplits,
    recurringRules,
    recurringOccurrences,
    tuitionStudents,
    contacts,
    debtEntries,
    monthlyGoals,
    savingsGoals,
    categoryReallocations,
  ] = await Promise.all([
    db.wallets.toArray(),
    db.categories.toArray(),
    db.transactions.toArray(),
    db.transactionSplits.toArray(),
    db.recurringRules.toArray(),
    db.recurringOccurrences.toArray(),
    db.tuitionStudents.toArray(),
    db.contacts.toArray(),
    db.debtEntries.toArray(),
    db.monthlyGoals.toArray(),
    db.savingsGoals.toArray(),
    db.categoryReallocations.toArray(),
  ]);
  return {
    wallets,
    categories,
    transactions,
    transactionSplits,
    recurringRules,
    recurringOccurrences,
    tuitionStudents,
    contacts,
    debtEntries,
    monthlyGoals,
    savingsGoals,
    categoryReallocations,
  };
}

function makeMockApi() {
  const callOrder: string[] = [];
  const pushedTombstones: SyncPushRecord[][] = [];
  const purgeItemsCalls: Array<Array<{ table: string; id: string }>> = [];
  const purgeCalls: number[] = [];

  const api: SyncApiClient = {
    push: vi.fn((req: SyncPushRequest) => {
      callOrder.push('push');
      pushedTombstones.push(req.records);
      return Promise.resolve({
        serverTime: '2026-12-30T04:00:00.000Z',
        currentSeq: 10,
        results: req.records.map((r) => ({
          table: r.table,
          id: r.record.id,
          status: 'accepted' as const,
          syncSeq: 10,
          appliedCreatedAt: r.record.createdAt,
          appliedUpdatedAt: r.record.updatedAt,
          appliedDeletedAt: r.record.deletedAt,
          wasClockClamped: false,
        })),
      });
    }),
    pull: vi.fn(),
    purge: vi.fn((days?: number) => {
      const resolvedDays = days ?? 30;
      callOrder.push('purge');
      purgeCalls.push(resolvedDays);
      return Promise.resolve({
        serverTime: '2026-12-30T04:00:00.000Z',
        cutoffIso: '2026-11-30T04:00:00.000Z',
        retentionDays: resolvedDays,
        purgedTotal: 0,
        purgedByTable: {},
      });
    }),
    purgeItems: vi.fn((req: SyncPurgeItemsRequest) => {
      callOrder.push('purgeItems');
      purgeItemsCalls.push(req.items);
      return Promise.resolve({
        serverTime: '2026-12-30T04:00:00.000Z',
        purgedTotal: req.items.length,
        purgedByTable: {},
      });
    }),
  };

  return { api, callOrder, pushedTombstones, purgeItemsCalls, purgeCalls };
}

async function seedTrashBase(db: FinPulseDatabase, nowIso = '2026-12-01T00:00:00.000Z') {
  const outbox = createSyncOutbox(db, {
    getDeviceId: () => Promise.resolve('device-trash'),
    now: () => new Date(nowIso),
  });
  const prefs = createDefaultPreferences({ deviceId: 'device-trash', nowIso });
  const cats = createStarterCategories({ deviceId: 'device-trash', nowIso });
  const wallets = createStarterWallets({
    deviceId: 'device-trash',
    nowIso,
  });
  await outbox.putSyncedRecordsBatch([
    { table: 'appPreferences', record: prefs },
    ...cats.map((record) => ({ table: 'categories' as const, record })),
    ...wallets.map((record) => ({ table: 'wallets' as const, record })),
  ]);
  const cash = wallets[0];
  const bkash = wallets[1];
  const food = cats.find((c) => c.parentId !== null && c.name === 'Food');
  const transport = cats.find((c) => c.parentId !== null && c.name === 'Transport');
  const fees = cats.find((c) => c.parentId !== null && c.name === 'Fees/Charges');
  if (!cash || !bkash || !food || !transport || !fees) {
    throw new Error('Missing starter fixture.');
  }
  return { outbox, cash, bkash, food, transport, fees };
}

describe('Trash service — countdown, grouping, restore, auto-purge & zombie guard (Seam 3)', () => {
  it('computes remaining days clamped to 0..30', () => {
    const nowMs = Date.parse('2026-12-30T12:00:00.000Z');
    expect(computeTrashDaysRemaining('2026-12-30T11:00:00.000Z', nowMs)).toBe(30);
    expect(computeTrashDaysRemaining('2026-12-20T12:00:00.000Z', nowMs)).toBe(20);
    expect(computeTrashDaysRemaining('2026-11-30T12:00:00.000Z', nowMs)).toBe(0);
    expect(computeTrashDaysRemaining('2026-10-01T12:00:00.000Z', nowMs)).toBe(0);
  });

  it('groups transfer+fee and split lines matching header deletedAt (skipping earlier edited-out split), and restores cleanly marking dirty', async () => {
    const db = makeDb('group-restore');
    const deletedAt = '2026-12-25T10:00:00.000Z';
    const earlierSplitDelete = '2026-12-24T10:00:00.000Z';
    const { outbox, cash, bkash, food, transport, fees } = await seedTrashBase(db);

    await db.transactions.bulkPut([
      {
        id: 'tx-transfer',
        createdAt: deletedAt,
        updatedAt: deletedAt,
        deletedAt,
        deviceId: 'device-trash',
        syncSeq: 5,
        kind: 'transfer',
        date: '2026-12-25',
        occurredAt: deletedAt,
        totalAmountPaisa: 10000,
        walletId: cash.id,
        targetWalletId: bkash.id,
        linkedParentTransactionId: null,
        subCategoryId: null,
        isSplit: false,
        necessity: 'essential',
        tags: [],
        note: 'Cash to bKash',
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
      {
        id: 'tx-fee',
        createdAt: deletedAt,
        updatedAt: deletedAt,
        deletedAt,
        deviceId: 'device-trash',
        syncSeq: 5,
        kind: 'expense',
        date: '2026-12-25',
        occurredAt: deletedAt,
        totalAmountPaisa: 1850,
        walletId: cash.id,
        targetWalletId: null,
        linkedParentTransactionId: 'tx-transfer',
        subCategoryId: fees.id,
        isSplit: false,
        necessity: 'essential',
        tags: [],
        note: 'Cash-out fee',
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
      {
        id: 'tx-split',
        createdAt: deletedAt,
        updatedAt: deletedAt,
        deletedAt,
        deviceId: 'device-trash',
        syncSeq: 6,
        kind: 'expense',
        date: '2026-12-25',
        occurredAt: deletedAt,
        totalAmountPaisa: 8000,
        walletId: cash.id,
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: null,
        isSplit: true,
        necessity: 'essential',
        tags: [],
        note: 'Split lunch',
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
    ]);
    await db.transactionSplits.bulkPut([
      {
        id: 'sp-old-removed',
        createdAt: earlierSplitDelete,
        updatedAt: earlierSplitDelete,
        deletedAt: earlierSplitDelete,
        deviceId: 'device-trash',
        syncSeq: 4,
        transactionId: 'tx-split',
        subCategoryId: food.id,
        amountPaisa: 2000,
        necessity: 'want',
        tags: [],
        note: 'Old removed line',
      },
      {
        id: 'sp-a',
        createdAt: deletedAt,
        updatedAt: deletedAt,
        deletedAt,
        deviceId: 'device-trash',
        syncSeq: 6,
        transactionId: 'tx-split',
        subCategoryId: food.id,
        amountPaisa: 5000,
        necessity: 'essential',
        tags: [],
        note: null,
      },
      {
        id: 'sp-b',
        createdAt: deletedAt,
        updatedAt: deletedAt,
        deletedAt,
        deviceId: 'device-trash',
        syncSeq: 6,
        transactionId: 'tx-split',
        subCategoryId: transport.id,
        amountPaisa: 3000,
        necessity: 'want',
        tags: [],
        note: null,
      },
    ]);
    await db.savingsGoals.put({
      id: 'sg-deleted',
      createdAt: deletedAt,
      updatedAt: deletedAt,
      deletedAt,
      deviceId: 'device-trash',
      syncSeq: 7,
      name: 'Laptop Fund',
      targetAmountPaisa: 5000000,
      allocatedAmountPaisa: 100000,
      targetDate: null,
      icon: 'laptop',
      color: 'emerald',
      sortOrder: 0,
      isArchived: false,
    });

    const snap = await loadSnapshot(db);
    const listing = groupTrashEntries(snap, Date.parse('2026-12-30T10:00:00.000Z'));
    expect(listing.transactions).toHaveLength(2);
    expect(listing.otherItems).toHaveLength(1);
    expect(listing.otherItems[0]?.label).toBe('Laptop Fund');

    const transferGroup = listing.transactions.find((g) => g.primary.id === 'tx-transfer');
    expect(transferGroup?.linkedFees.map((f) => f.id)).toEqual(['tx-fee']);
    expect(transferGroup?.daysRemaining).toBe(25);

    const splitGroup = listing.transactions.find((g) => g.primary.id === 'tx-split');
    // Earlier edited-out split line is EXCLUDED from the group's restorable splits!
    expect(splitGroup?.splits.map((s) => s.id).sort()).toEqual(['sp-a', 'sp-b']);

    // Restore transfer+fee pair atomically and mark dirty
    if (!transferGroup || !splitGroup) {
      throw new Error('Missing expected Trash groups.');
    }
    await restoreTrashGroup(outbox, db, transferGroup);
    expect((await db.transactions.get('tx-transfer'))?.deletedAt).toBeNull();
    expect((await db.transactions.get('tx-fee'))?.deletedAt).toBeNull();
    expect(await db.localState.get(makeDirtyKey('transactions', 'tx-transfer'))).toBeDefined();
    expect(await db.localState.get(makeDirtyKey('transactions', 'tx-fee'))).toBeDefined();

    // Restore split receipt — old removed split stays deleted!
    await restoreTrashGroup(outbox, db, splitGroup);
    expect((await db.transactions.get('tx-split'))?.deletedAt).toBeNull();
    expect((await db.transactionSplits.get('sp-a'))?.deletedAt).toBeNull();
    expect((await db.transactionSplits.get('sp-b'))?.deletedAt).toBeNull();
    expect((await db.transactionSplits.get('sp-old-removed'))?.deletedAt).toBe(earlierSplitDelete);
  });

  it('prevents D1 zombie rows by pushing unpushed tombstone BEFORE purgeItems (both online immediately and offline -> reconnect sweep)', async () => {
    const db = makeDb('zombie-guard');
    const nowIso = '2026-12-30T04:00:00.000Z';
    const { outbox, cash, food } = await seedTrashBase(db, nowIso);

    // Previously synced row (syncSeq = 42), soft-deleted locally with UN-PUSHED dirty flag!
    await db.transactions.put({
      id: 'tx-synced-then-deleted',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: nowIso,
      deletedAt: nowIso,
      deviceId: 'device-trash',
      syncSeq: 42,
      kind: 'expense',
      date: '2026-12-10',
      occurredAt: '2026-12-10T00:00:00.000Z',
      totalAmountPaisa: 2500,
      walletId: cash.id,
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: food.id,
      isSplit: false,
      necessity: 'essential',
      tags: [],
      note: 'Online permanent delete',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    });
    await db.localState.put({
      key: makeDirtyKey('transactions', 'tx-synced-then-deleted'),
      value: {
        table: 'transactions',
        id: 'tx-synced-then-deleted',
        updatedAt: nowIso,
        mutationToken: 'tok-1',
      },
      updatedAt: nowIso,
    });

    // Case A: Online permanent delete pushes tombstone FIRST, then calls purgeItems!
    const onlineMock = makeMockApi();
    await permanentlyDeleteTrashRefs(
      outbox,
      db,
      onlineMock.api,
      [{ table: 'transactions', id: 'tx-synced-then-deleted' }],
      { isOnline: true, isAuthenticated: true },
    );
    expect(onlineMock.callOrder).toEqual(['push', 'purgeItems']);
    expect(onlineMock.pushedTombstones[0]?.[0]?.record.id).toBe('tx-synced-then-deleted');
    expect(onlineMock.pushedTombstones[0]?.[0]?.record.deletedAt).toBe(nowIso);
    expect(await db.transactions.get('tx-synced-then-deleted')).toBeUndefined();
    expect(await readPendingCloudPurgeQueue(db)).toEqual([]);

    // Case B: Offline permanent delete saves tombstone in pendingCloudPurgeIds; later online sweep flushes push -> purgeItems -> purge(30)
    await db.transactions.put({
      id: 'tx-offline-deleted',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: nowIso,
      deletedAt: nowIso,
      deviceId: 'device-trash',
      syncSeq: 55,
      kind: 'expense',
      date: '2026-12-11',
      occurredAt: '2026-12-11T00:00:00.000Z',
      totalAmountPaisa: 3300,
      walletId: cash.id,
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: food.id,
      isSplit: false,
      necessity: 'want',
      tags: [],
      note: 'Offline permanent delete',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    });
    await db.localState.put({
      key: makeDirtyKey('transactions', 'tx-offline-deleted'),
      value: {
        table: 'transactions',
        id: 'tx-offline-deleted',
        updatedAt: nowIso,
        mutationToken: 'tok-2',
      },
      updatedAt: nowIso,
    });

    const offlineMock = makeMockApi();
    await permanentlyDeleteTrashRefs(
      outbox,
      db,
      offlineMock.api,
      [{ table: 'transactions', id: 'tx-offline-deleted' }],
      { isOnline: false, isAuthenticated: true },
    );
    expect(offlineMock.callOrder).toEqual([]);
    const queued = await readPendingCloudPurgeQueue(db);
    expect(queued).toHaveLength(1);
    expect(queued[0]?.tombstone?.record.deletedAt).toBe(nowIso);

    // Reconnect sweep flushes queued tombstone push -> purgeItems -> purge(30)
    const sweepMock = makeMockApi();
    await runAutoPurgeSweep(outbox, db, sweepMock.api, {
      isOnline: true,
      isAuthenticated: true,
      force: true,
      nowMs: Date.parse(nowIso),
    });
    expect(sweepMock.callOrder).toEqual(['push', 'purgeItems', 'purge']);
    expect(sweepMock.purgeCalls).toEqual([30]);
    expect(await readPendingCloudPurgeQueue(db)).toEqual([]);
    expect((await db.localState.get(LOCAL_STATE_KEYS.lastAutoPurgeAt))?.value).toBe(nowIso);
  });

  it('auto-purges >30-day expired tombstones children-before-parents locally with zero FK errors and preserves <30-day rows', async () => {
    const db = makeDb('auto-purge-30d');
    const expiredIso = '2026-11-01T00:00:00.000Z';
    const freshDeletedIso = '2026-12-20T00:00:00.000Z';
    const nowMs = Date.parse('2026-12-30T04:00:00.000Z');
    const { outbox, cash, bkash, fees } = await seedTrashBase(db);

    await db.transactions.bulkPut([
      {
        id: 'tx-expired-transfer',
        createdAt: expiredIso,
        updatedAt: expiredIso,
        deletedAt: expiredIso,
        deviceId: 'device-trash',
        syncSeq: 1,
        kind: 'transfer',
        date: '2026-10-30',
        occurredAt: expiredIso,
        totalAmountPaisa: 5000,
        walletId: cash.id,
        targetWalletId: bkash.id,
        linkedParentTransactionId: null,
        subCategoryId: null,
        isSplit: false,
        necessity: 'essential',
        tags: [],
        note: 'Expired transfer',
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
      {
        id: 'tx-expired-fee',
        createdAt: expiredIso,
        updatedAt: expiredIso,
        deletedAt: expiredIso,
        deviceId: 'device-trash',
        syncSeq: 1,
        kind: 'expense',
        date: '2026-10-30',
        occurredAt: expiredIso,
        totalAmountPaisa: 500,
        walletId: cash.id,
        targetWalletId: null,
        linkedParentTransactionId: 'tx-expired-transfer',
        subCategoryId: fees.id,
        isSplit: false,
        necessity: 'essential',
        tags: [],
        note: 'Expired fee',
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
      {
        id: 'tx-recent-trash',
        createdAt: freshDeletedIso,
        updatedAt: freshDeletedIso,
        deletedAt: freshDeletedIso,
        deviceId: 'device-trash',
        syncSeq: 2,
        kind: 'expense',
        date: '2026-12-19',
        occurredAt: freshDeletedIso,
        totalAmountPaisa: 1200,
        walletId: cash.id,
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: fees.id,
        isSplit: false,
        necessity: 'want',
        tags: [],
        note: 'Recent trash',
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
    ]);

    const res = await runAutoPurgeSweep(outbox, db, null, {
      isOnline: false,
      isAuthenticated: false,
      force: true,
      nowMs,
    });
    expect(res.localPurgedTotal).toBe(2);
    expect(await db.transactions.get('tx-expired-fee')).toBeUndefined();
    expect(await db.transactions.get('tx-expired-transfer')).toBeUndefined();
    expect(await db.transactions.get('tx-recent-trash')).toBeDefined();
  });

  it('retains queued item on rejected tombstone push (C1), flushes reconnect queue inside 12h cooldown (C2), and does not resurrect earlier removed transfer fees (C7)', async () => {
    const db = makeDb('c1-c2-c7');
    const t1 = '2026-12-20T00:00:00.000Z';
    const t2 = '2026-12-25T00:00:00.000Z';
    const nowIso = '2026-12-30T04:00:00.000Z';
    const nowMs = Date.parse(nowIso);
    const { outbox, cash, bkash, fees } = await seedTrashBase(db, t1);

    // C7: Fee F1 removed during EditTransferDrawer at t1; transfer deleted later at t2.
    await db.transactions.bulkPut([
      {
        id: 'tx-t',
        createdAt: t1,
        updatedAt: t2,
        deletedAt: t2,
        deviceId: 'device-trash',
        syncSeq: 5,
        kind: 'transfer',
        date: '2026-12-20',
        occurredAt: t1,
        totalAmountPaisa: 10000,
        walletId: cash.id,
        targetWalletId: bkash.id,
        linkedParentTransactionId: null,
        subCategoryId: null,
        isSplit: false,
        necessity: 'essential',
        tags: [],
        note: 'Transfer',
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
      {
        id: 'tx-f-old',
        createdAt: t1,
        updatedAt: t1,
        deletedAt: t1,
        deviceId: 'device-trash',
        syncSeq: 5,
        kind: 'expense',
        date: '2026-12-20',
        occurredAt: t1,
        totalAmountPaisa: 1000,
        walletId: cash.id,
        targetWalletId: null,
        linkedParentTransactionId: 'tx-t',
        subCategoryId: fees.id,
        isSplit: false,
        necessity: 'essential',
        tags: [],
        note: 'Previously removed fee',
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
    ]);
    const listing = groupTrashEntries(await loadSnapshot(db), nowMs);
    const txTGroup = listing.transactions.find((g) => g.primary.id === 'tx-t');
    expect(txTGroup?.linkedFees).toEqual([]);
    expect(listing.transactions.some((g) => g.primary.id === 'tx-f-old')).toBe(true);

    // C1: Rejected tombstone push MUST keep item in pendingCloudPurgeIds and skip purgeItems!
    await db.transactions.put({
      id: 'tx-rejected',
      createdAt: t1,
      updatedAt: nowIso,
      deletedAt: nowIso,
      deviceId: 'device-trash',
      syncSeq: 9,
      kind: 'expense',
      date: '2026-12-20',
      occurredAt: t1,
      totalAmountPaisa: 500,
      walletId: cash.id,
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: fees.id,
      isSplit: false,
      necessity: 'want',
      tags: [],
      note: 'Rejected',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    });
    const rejectingApi: SyncApiClient = {
      push: vi.fn((req: SyncPushRequest) =>
        Promise.resolve({
          serverTime: nowIso,
          currentSeq: 10,
          results: req.records.map((r) => ({
            table: r.table,
            id: r.record.id,
            status: 'rejected' as const,
            reason: 'db_constraint_error' as const,
            message: 'Simulated push reject',
          })),
        }),
      ),
      pull: vi.fn(),
      purge: vi.fn(() =>
        Promise.resolve({
          serverTime: nowIso,
          cutoffIso: '2026-11-30T04:00:00.000Z',
          retentionDays: 30,
          purgedTotal: 0,
          purgedByTable: {},
        }),
      ),
      purgeItems: vi.fn(() =>
        Promise.resolve({ serverTime: nowIso, purgedTotal: 0, purgedByTable: {} }),
      ),
    };
    const permRes = await permanentlyDeleteTrashRefs(
      outbox,
      db,
      rejectingApi,
      [{ table: 'transactions', id: 'tx-rejected' }],
      { isOnline: true, isAuthenticated: true },
    );
    expect(rejectingApi.purgeItems).not.toHaveBeenCalled();
    expect(permRes.queuedForCloud).toBe(1);
    expect(permRes.cloudError).toContain('Simulated push reject');

    // C2: Even when `lastAutoPurgeAt` is within 12h, reconnect sweep STILL flushes queued items!
    await db.localState.put({
      key: LOCAL_STATE_KEYS.lastAutoPurgeAt,
      value: nowIso,
      updatedAt: nowIso,
    });
    const okApi = makeMockApi();
    const sweepRes = await runAutoPurgeSweep(outbox, db, okApi.api, {
      isOnline: true,
      isAuthenticated: true,
      nowMs: nowMs + 60_000, // Only 1 min after lastAutoPurgeAt
    });
    expect(sweepRes.skippedByThrottle).toBe(true);
    expect(sweepRes.pendingCloudFlushed).toBe(1);
    expect(okApi.callOrder).toEqual(['push', 'purgeItems']);
  });
});

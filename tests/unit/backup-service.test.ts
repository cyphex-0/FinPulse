import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { BackupError, buildBackupEnvelope } from '../../src/shared/backup';
import type { SyncedSnapshotV1 } from '../../src/shared/schema';
import {
  createDefaultPreferences,
  createStarterCategories,
  createStarterWallets,
} from '../../src/shared/seeds';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db';
import {
  DIRTY_OUTBOX_PREFIX,
  LOCAL_STATE_KEYS,
  writeLocalState,
} from '../../src/client/storage/local-state';
import { createSyncOutbox } from '../../src/client/sync/outbox';
import {
  buildFullLedgerCsv,
  exportBackupJson,
  exportSnapshotFromDb,
  importBackupFullReplace,
  importBackupMerge,
  inspectBackupFile,
} from '../../src/client/features/backup/backup-service';

const openDbs: FinPulseDatabase[] = [];

function makeDb(suffix: string): FinPulseDatabase {
  const db = createFinPulseDb(`finpulse-backup-test-${suffix}-${crypto.randomUUID()}`);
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

async function seedBase(db: FinPulseDatabase, nowIso = '2026-12-20T00:00:00.000Z') {
  const outbox = createSyncOutbox(db, {
    getDeviceId: () => Promise.resolve('device-local'),
    now: () => new Date(nowIso),
  });
  const prefs = createDefaultPreferences({ deviceId: 'device-local', nowIso });
  const cats = createStarterCategories({ deviceId: 'device-local', nowIso });
  const wallets = createStarterWallets({
    deviceId: 'device-local',
    nowIso,
  });
  await outbox.putSyncedRecordsBatch([
    { table: 'appPreferences', record: prefs },
    ...cats.map((record) => ({ table: 'categories' as const, record })),
    ...wallets.map((record) => ({ table: 'wallets' as const, record })),
  ]);
  const cash = wallets[0];
  const food = cats.find((c) => c.parentId !== null && c.name === 'Food');
  const personal = cats.find(
    (c) => c.parentId !== null && c.name !== 'Food' && c.role === 'expense',
  );
  if (!cash || !food || !personal) {
    throw new Error('Missing starter fixture records.');
  }
  return { outbox, prefs, cats, wallets, cash, food, personal };
}

describe('backup service — export, tamper guard, LWW Merge, atomic Full Replace, Full CSV (Seam 2)', () => {
  it('rejects tampered backup JSON before touching any local Dexie row', async () => {
    const db = makeDb('tamper');
    const { outbox, cash, food } = await seedBase(db);
    await outbox.putSyncedRecord('transactions', {
      id: 'tx-keep',
      kind: 'expense',
      date: '2026-12-21',
      occurredAt: '2026-12-21T06:00:00.000Z',
      totalAmountPaisa: 3000,
      walletId: cash.id,
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: food.id,
      isSplit: false,
      necessity: 'essential',
      tags: [],
      note: 'Keep me intact',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    });

    const exported = await exportBackupJson(db, {
      timezone: 'Asia/Dhaka',
      exportedAt: '2026-12-22T00:00:00.000Z',
    });
    const parsed = JSON.parse(exported.json) as Record<string, unknown>;
    const payload = parsed['payload'] as SyncedSnapshotV1;
    if (payload.transactions[0]) {
      payload.transactions[0].totalAmountPaisa = 999900;
    }

    await expect(inspectBackupFile(JSON.stringify(parsed))).rejects.toMatchObject({
      code: 'CHECKSUM_MISMATCH',
    });

    const localTx = await db.transactions.get('tx-keep');
    expect(localTx?.totalAmountPaisa).toBe(3000);
    expect(localTx?.note).toBe('Keep me intact');
  });

  it('merges idempotently via LWW preserving newer local edits, inserting missing rows, deduping unique keys, and clearing overlapping pendingCloudPurgeIds', async () => {
    const db = makeDb('merge');
    const { outbox, cash, food } = await seedBase(db, '2026-12-20T00:00:00.000Z');

    // Local tx that is NEWER than incoming backup
    await db.transactions.put({
      id: 'tx-newer-local',
      createdAt: '2026-12-20T01:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
      deletedAt: null,
      deviceId: 'device-local',
      syncSeq: 12,
      kind: 'expense',
      date: '2026-12-20',
      occurredAt: '2026-12-20T01:00:00.000Z',
      totalAmountPaisa: 7500,
      walletId: cash.id,
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: food.id,
      isSplit: false,
      necessity: 'essential',
      tags: [],
      note: 'Local newer edit',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    });

    // Local monthlyGoal with id `goal-local` for 2026-12 (OLDER than incoming `goal-backup`)
    await db.monthlyGoals.put({
      id: 'goal-local',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-05T00:00:00.000Z',
      deletedAt: null,
      deviceId: 'device-local',
      syncSeq: 3,
      monthKey: '2026-12',
      baseSpendingLimitPaisa: 50000,
      savingsTargetPaisa: 100000,
      neutralizationMode: 'none',
      manualPartialNeutralizePaisa: null,
      reviewCompletedAt: null,
    });

    // Simulate a previously queued permanent delete that is about to be restored by Merge
    await writeLocalState(
      LOCAL_STATE_KEYS.pendingCloudPurgeIds,
      [{ table: 'transactions', id: 'tx-missing-from-local' }],
      db,
    );

    const snapshot = await exportSnapshotFromDb(db);
    const incoming: SyncedSnapshotV1 = {
      ...snapshot,
      monthlyGoals: [
        {
          id: 'goal-backup',
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-26T00:00:00.000Z',
          deletedAt: null,
          deviceId: 'device-remote',
          syncSeq: 99,
          monthKey: '2026-12',
          baseSpendingLimitPaisa: 80000,
          savingsTargetPaisa: 150000,
          neutralizationMode: 'none',
          manualPartialNeutralizePaisa: null,
          reviewCompletedAt: null,
        },
      ],
      transactions: [
        {
          id: 'tx-newer-local',
          createdAt: '2026-12-20T01:00:00.000Z',
          updatedAt: '2026-12-21T00:00:00.000Z', // OLDER than local 2026-12-25
          deletedAt: null,
          deviceId: 'device-remote',
          syncSeq: 9,
          kind: 'expense',
          date: '2026-12-20',
          occurredAt: '2026-12-20T01:00:00.000Z',
          totalAmountPaisa: 1000,
          walletId: cash.id,
          targetWalletId: null,
          linkedParentTransactionId: null,
          subCategoryId: food.id,
          isSplit: false,
          necessity: 'want',
          tags: [],
          note: 'Stale backup edit',
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
        {
          id: 'tx-missing-from-local',
          createdAt: '2026-12-22T00:00:00.000Z',
          updatedAt: '2026-12-22T00:00:00.000Z',
          deletedAt: null,
          deviceId: 'device-remote',
          syncSeq: 15,
          kind: 'expense',
          date: '2026-12-22',
          occurredAt: '2026-12-22T00:00:00.000Z',
          totalAmountPaisa: 4200,
          walletId: cash.id,
          targetWalletId: null,
          linkedParentTransactionId: null,
          subCategoryId: food.id,
          isSplit: false,
          necessity: 'want',
          tags: ['tea'],
          note: 'Inserted by merge',
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      ],
    };

    const mergeResult = await importBackupMerge(outbox, db, incoming);
    expect(mergeResult.insertedCount).toBe(1);
    expect(mergeResult.conflictResolvedCount).toBe(1);
    expect(mergeResult.skippedCount).toBeGreaterThanOrEqual(1);

    // Newer local edit preserved!
    expect((await db.transactions.get('tx-newer-local'))?.totalAmountPaisa).toBe(7500);
    // Missing row inserted & marked dirty for sync!
    expect((await db.transactions.get('tx-missing-from-local'))?.totalAmountPaisa).toBe(4200);
    expect(
      await db.localState.get(`${DIRTY_OUTBOX_PREFIX}transactions:tx-missing-from-local`),
    ).toBeDefined();
    // Unique monthKey goal deduped cleanly (C6): existing `goal-local` updated IN-PLACE so D1 push converges!
    expect(await db.monthlyGoals.get('goal-backup')).toBeUndefined();
    expect((await db.monthlyGoals.get('goal-local'))?.baseSpendingLimitPaisa).toBe(80000);
    // Imported ID stripped from pendingCloudPurgeIds!
    const purgeQueue = await db.localState.get(LOCAL_STATE_KEYS.pendingCloudPurgeIds);
    expect(purgeQueue?.value).toEqual([]);

    // Re-running identical Merge is 100% idempotent
    const secondRun = await importBackupMerge(outbox, db, incoming);
    expect(secondRun.insertedCount).toBe(0);
    expect(secondRun.updatedCount).toBe(0);
    expect(secondRun.conflictResolvedCount).toBe(0);
  });

  it('replaces all 14 synced tables atomically, resets syncSeq to 0, marks dirty, preserves local PIN/session/cursor, and rejects duplicate keys without partial wipe', async () => {
    const db = makeDb('replace');
    const { outbox, cash, food } = await seedBase(db, '2026-12-20T00:00:00.000Z');
    await outbox.putSyncedRecord('transactions', {
      id: 'tx-old-local',
      kind: 'expense',
      date: '2026-12-20',
      occurredAt: '2026-12-20T02:00:00.000Z',
      totalAmountPaisa: 1111,
      walletId: cash.id,
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: food.id,
      isSplit: false,
      necessity: 'essential',
      tags: [],
      note: 'Old local row',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    });

    // Populate device-local settings that MUST survive Full Replace!
    await writeLocalState(LOCAL_STATE_KEYS.pinEnabled, true, db);
    await writeLocalState(LOCAL_STATE_KEYS.pinHashHex, 'abcdef01', db);
    await writeLocalState(LOCAL_STATE_KEYS.pinSaltHex, '12345678', db);
    await writeLocalState(LOCAL_STATE_KEYS.lastSyncedSeq, 77, db);
    await writeLocalState(
      LOCAL_STATE_KEYS.cachedProfile,
      {
        email: 'owner@example.test',
        displayName: 'Owner',
        pictureUrl: null,
        signedInOnce: true,
      },
      db,
    );
    await writeLocalState(
      LOCAL_STATE_KEYS.pendingCloudPurgeIds,
      [{ table: 'transactions', id: 'tx-restored' }],
      db,
    );

    const baseSnapshot = await exportSnapshotFromDb(db);
    // Test 1: Bad snapshot with duplicate monthlyGoals monthKey throws BackupError('INVALID_PAYLOAD') with ZERO local wipe
    const badSnapshot: SyncedSnapshotV1 = {
      ...baseSnapshot,
      monthlyGoals: [
        {
          id: 'g-1',
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
          deletedAt: null,
          deviceId: 'other',
          syncSeq: 5,
          monthKey: '2026-12',
          baseSpendingLimitPaisa: 50000,
          savingsTargetPaisa: null,
          neutralizationMode: 'none',
          manualPartialNeutralizePaisa: null,
          reviewCompletedAt: null,
        },
        {
          id: 'g-2',
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-02T00:00:00.000Z',
          deletedAt: null,
          deviceId: 'other',
          syncSeq: 6,
          monthKey: '2026-12',
          baseSpendingLimitPaisa: 60000,
          savingsTargetPaisa: null,
          neutralizationMode: 'none',
          manualPartialNeutralizePaisa: null,
          reviewCompletedAt: null,
        },
      ],
    };
    await expect(importBackupFullReplace(outbox, db, badSnapshot)).rejects.toBeInstanceOf(
      BackupError,
    );
    expect(await db.transactions.get('tx-old-local')).toBeDefined();

    // Test 2: Valid Full Replace swaps atomically
    const replacement: SyncedSnapshotV1 = {
      ...baseSnapshot,
      transactions: [
        {
          id: 'tx-restored',
          createdAt: '2026-12-21T00:00:00.000Z',
          updatedAt: '2026-12-21T00:00:00.000Z',
          deletedAt: null,
          deviceId: 'other-device',
          syncSeq: 999,
          kind: 'expense',
          date: '2026-12-21',
          occurredAt: '2026-12-21T00:00:00.000Z',
          totalAmountPaisa: 8888,
          walletId: cash.id,
          targetWalletId: null,
          linkedParentTransactionId: null,
          subCategoryId: food.id,
          isSplit: false,
          necessity: 'essential',
          tags: ['restored'],
          note: 'From backup',
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      ],
    };

    const replaceResult = await importBackupFullReplace(outbox, db, replacement);
    expect(replaceResult.dirtyMarkedCount).toBe(replaceResult.replacedTotal);
    expect(await db.transactions.get('tx-old-local')).toBeUndefined();
    const restored = await db.transactions.get('tx-restored');
    expect(restored?.totalAmountPaisa).toBe(8888);
    expect(restored?.syncSeq).toBe(0); // Reset to 0!
    expect(await db.localState.get(`${DIRTY_OUTBOX_PREFIX}transactions:tx-restored`)).toBeDefined();
    expect(
      await db.localState.get(`${DIRTY_OUTBOX_PREFIX}transactions:tx-old-local`),
    ).toBeUndefined();

    // Device-local PIN, cachedProfile, lastSyncedSeq strictly preserved!
    expect((await db.localState.get(LOCAL_STATE_KEYS.pinEnabled))?.value).toBe(true);
    expect((await db.localState.get(LOCAL_STATE_KEYS.pinHashHex))?.value).toBe('abcdef01');
    expect((await db.localState.get(LOCAL_STATE_KEYS.pinSaltHex))?.value).toBe('12345678');
    expect((await db.localState.get(LOCAL_STATE_KEYS.lastSyncedSeq))?.value).toBe(77);
    expect((await db.localState.get(LOCAL_STATE_KEYS.cachedProfile))?.value).toMatchObject({
      email: 'owner@example.test',
    });
    expect((await db.localState.get(LOCAL_STATE_KEYS.pendingCloudPurgeIds))?.value).toEqual([]);

    // Encrypted envelope round-trip via inspectBackupFile
    const encEnv = await buildBackupEnvelope(replacement, {
      timezone: 'Asia/Dhaka',
      passphrase: 'strong-passphrase-123',
    });
    const encJson = JSON.stringify(encEnv);
    const needsPass = await inspectBackupFile(encJson);
    expect(needsPass.status).toBe('needs_passphrase');
    const ready = await inspectBackupFile(encJson, 'strong-passphrase-123');
    expect(ready.status).toBe('ready');

    // C9: Replacing with an empty backup still notifies outbox subscribers!
    let mutatedCount = 0;
    const unsubscribe = outbox.subscribeToOutboxMutations(() => {
      mutatedCount += 1;
    });
    const emptySnapshot: SyncedSnapshotV1 = {
      schemaVersion: 1,
      appPreferences: [],
      categories: [],
      wallets: [],
      contacts: [],
      tuitionStudents: [],
      savingsGoals: [],
      monthlyGoals: [],
      recurringRules: [],
      transactions: [],
      transactionSplits: [],
      quickTemplates: [],
      recurringOccurrences: [],
      debtEntries: [],
      categoryReallocations: [],
    };
    const emptyRes = await importBackupFullReplace(outbox, db, emptySnapshot);
    unsubscribe();
    expect(emptyRes.replacedTotal).toBe(0);
    expect(mutatedCount).toBe(1);
  });

  it('builds Full Ledger CSV with UTF-8 BOM, Bengali text, split details, formula-escaped text only, and intact negative amounts', async () => {
    const db = makeDb('csv');
    const { outbox, cash, food, personal } = await seedBase(db);
    await outbox.putSyncedRecordsBatch([
      {
        table: 'transactions',
        record: {
          id: 'tx-split',
          kind: 'expense',
          date: '2026-12-28',
          occurredAt: '2026-12-28T10:00:00.000Z',
          totalAmountPaisa: 80000,
          walletId: cash.id,
          targetWalletId: null,
          linkedParentTransactionId: null,
          subCategoryId: null,
          isSplit: true,
          necessity: 'essential',
          tags: ['bazar'],
          note: '=SUM(A1:A2)',
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      },
      {
        table: 'transactionSplits',
        record: {
          id: 'sp-1',
          transactionId: 'tx-split',
          subCategoryId: food.id,
          amountPaisa: 50000,
          necessity: 'essential',
          tags: [],
          note: null,
        },
      },
      {
        table: 'transactionSplits',
        record: {
          id: 'sp-2',
          transactionId: 'tx-split',
          subCategoryId: personal.id,
          amountPaisa: 30000,
          necessity: 'want',
          tags: [],
          note: null,
        },
      },
      {
        table: 'transactions',
        record: {
          id: 'tx-deleted',
          deletedAt: '2026-12-29T00:00:00.000Z',
          kind: 'expense',
          date: '2026-12-29',
          occurredAt: '2026-12-29T00:00:00.000Z',
          totalAmountPaisa: 5555,
          walletId: cash.id,
          targetWalletId: null,
          linkedParentTransactionId: null,
          subCategoryId: food.id,
          isSplit: false,
          necessity: 'want',
          tags: [],
          note: 'Should be excluded',
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      },
    ]);

    const snapshot = await exportSnapshotFromDb(db);
    const csv = buildFullLedgerCsv(snapshot, { timeZone: 'Asia/Dhaka' });
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('মানিব্যাগ');
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).toContain(',-800,800,'); // Negative numeric column NOT escaped with single quote!
    expect(csv).toContain('Food: 500 (Essential)');
    expect(csv).toContain('300 (Want)');
    expect(csv).not.toContain('Should be excluded');
  });
});

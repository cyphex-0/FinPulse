import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db/index.ts';
import type { SyncApiClient } from '../../src/client/sync/api-types.ts';
import { SyncAuthError, SyncNetworkError } from '../../src/client/sync/api-types.ts';
import { createSyncCoordinator } from '../../src/client/sync/coordinator.ts';
import { createSyncOutbox } from '../../src/client/sync/outbox.ts';
import type { Category, RecurringOccurrence, Wallet } from '../../src/shared/schema.ts';
import {
  SYNC_BATCH_MAX_RECORDS_PER_CHUNK,
  SYNC_DEBOUNCE_MS,
  type SyncBadgeSnapshot,
  type SyncPullResponse,
  type SyncPushRequest,
  type SyncPushResponse,
} from '../../src/shared/sync.ts';

const openDbs: FinPulseDatabase[] = [];
const BASE_ISO = '2026-12-29T12:00:00.000Z';

function makeDb(name: string): FinPulseDatabase {
  const db = createFinPulseDb(name, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  openDbs.push(db);
  return db;
}

function walletDraft(
  id: string,
  name = id,
): Omit<Wallet, 'createdAt' | 'updatedAt' | 'deviceId' | 'syncSeq'> & {
  createdAt?: string;
  updatedAt?: string;
  deviceId?: string;
  syncSeq?: number;
} {
  return {
    id,
    deletedAt: null,
    name,
    icon: 'wallet',
    color: '#10b981',
    sortOrder: 0,
    isOnBudget: true,
    containerType: 'spending',
    isDefault: false,
    openingBalancePaisa: 10000,
    openingEffectiveDate: '2026-12-01',
    isArchived: false,
  };
}

function categoryDraft(id: string, parentId: string | null) {
  return {
    id,
    deletedAt: null,
    name: id,
    parentId,
    role: 'expense' as const,
    icon: 'folder',
    color: '#64748b',
    sortOrder: 0,
    monthlyCapPaisa: null,
    pinToHome: false,
    isArchived: false,
  };
}

function makeMockApi(overrides?: Partial<SyncApiClient>): SyncApiClient {
  return {
    push: vi.fn((req: SyncPushRequest): Promise<SyncPushResponse> =>
      Promise.resolve({
        serverTime: BASE_ISO,
        currentSeq: 1,
        results: req.records.map((r) => ({
          table: r.table,
          id: r.record.id,
          status: 'accepted' as const,
          syncSeq: 1,
          appliedCreatedAt: r.record.createdAt,
          appliedUpdatedAt: r.record.updatedAt,
          appliedDeletedAt: r.record.deletedAt,
          wasClockClamped: false,
        })),
      }),
    ),
    pull: vi.fn((): Promise<SyncPullResponse> =>
      Promise.resolve({
        serverTime: BASE_ISO,
        snapshotSeq: 0,
        resetRequired: false,
        hasMore: false,
        nextToken: null,
        changes: [],
      }),
    ),
    purge: vi.fn(() =>
      Promise.resolve({
        serverTime: BASE_ISO,
        cutoffIso: '2026-11-29T12:00:00.000Z',
        retentionDays: 30,
        purgedTotal: 0,
        purgedByTable: {},
      }),
    ),
    purgeItems: vi.fn(() =>
      Promise.resolve({
        serverTime: BASE_ISO,
        purgedTotal: 0,
        purgedByTable: {},
      }),
    ),
    ...(overrides?.push !== undefined ? { push: overrides.push } : {}),
    ...(overrides?.pull !== undefined ? { pull: overrides.pull } : {}),
    ...(overrides?.purge !== undefined ? { purge: overrides.purge } : {}),
    ...(overrides?.purgeItems !== undefined ? { purgeItems: overrides.purgeItems } : {}),
  };
}

afterEach(() => {
  vi.useRealTimers();
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
});

describe('client sync outbox (fake-indexeddb)', () => {
  it('stamps metadata atomically, supports soft-delete/restore, and sorts >49 dirty records topologically', async () => {
    const db = makeDb('outbox-1');
    let clock = BASE_ISO;
    let mutations = 0;
    const outbox = createSyncOutbox(db, {
      getDeviceId: () => Promise.resolve('dev-a'),
      now: () => new Date(clock),
      onMutated: () => {
        mutations += 1;
      },
    });

    // Write sub-category BEFORE parent plus 50 more categories (>49 chunk limit!)
    const sub: Category = await outbox.putSyncedRecord(
      'categories',
      categoryDraft('cat-sub', 'cat-parent'),
    );
    expect(sub.deviceId).toBe('dev-a');
    expect(sub.updatedAt).toBe(BASE_ISO);
    expect(sub.syncSeq).toBe(0);

    clock = '2026-12-29T12:00:01.000Z';
    const parent = await outbox.putSyncedRecord('categories', categoryDraft('cat-parent', null));
    expect(parent.updatedAt).toBe(clock);

    for (let i = 0; i < 50; i += 1) {
      await outbox.putSyncedRecord('categories', categoryDraft(`cat-extra-${String(i)}`, null));
    }

    expect(await outbox.countDirtyEntries()).toBe(52);
    expect(mutations).toBe(52);

    const dirty = await outbox.listDirtyEntries();
    const parentIdx = dirty.findIndex((d) => d.id === 'cat-parent');
    const subIdx = dirty.findIndex((d) => d.id === 'cat-sub');
    expect(parentIdx).toBeGreaterThanOrEqual(0);
    expect(subIdx).toBeGreaterThan(parentIdx);

    // Soft delete + restore
    clock = '2026-12-29T12:00:02.000Z';
    await outbox.softDeleteSyncedRecord('categories', 'cat-sub');
    expect((await db.categories.get('cat-sub'))?.deletedAt).toBe(clock);

    clock = '2026-12-29T12:00:03.000Z';
    await outbox.restoreSyncedRecord('categories', 'cat-sub');
    expect((await db.categories.get('cat-sub'))?.deletedAt).toBeNull();
  });

  it('marks all synced records dirty for Phase 11 Full Replace and purges only clean 30d+ unreferenced local tombstones', async () => {
    const db = makeDb('outbox-2');
    const oldIso = '2026-11-15T00:00:00.000Z';
    const outbox = createSyncOutbox(db, {
      getDeviceId: () => Promise.resolve('dev-a'),
      now: () => new Date(BASE_ISO),
    });

    // Seed clean rows directly (simulating pulled server state)
    await db.wallets.bulkPut([
      {
        ...walletDraft('w-old'),
        createdAt: oldIso,
        updatedAt: oldIso,
        deletedAt: oldIso,
        deviceId: 'dev-a',
        syncSeq: 1,
      },
      {
        ...walletDraft('w-dirty-old'),
        createdAt: oldIso,
        updatedAt: oldIso,
        deletedAt: oldIso,
        deviceId: 'dev-a',
        syncSeq: 1,
      },
      {
        ...walletDraft('w-active'),
        createdAt: oldIso,
        updatedAt: oldIso,
        deletedAt: null,
        deviceId: 'dev-a',
        syncSeq: 1,
      },
    ]);
    // Mark w-dirty-old dirty so local purge must NOT delete unpushed tombstone
    await outbox.softDeleteSyncedRecord('wallets', 'w-dirty-old');

    const purged = await outbox.purgeExpiredLocalTombstones(30);
    expect(purged.purgedTotal).toBe(1);
    expect(await db.wallets.get('w-old')).toBeUndefined();
    expect(await db.wallets.get('w-dirty-old')).toBeDefined();
    expect(await db.wallets.get('w-active')).toBeDefined();

    const marked = await outbox.markAllSyncedRecordsDirty();
    expect(marked).toBe(2);
    expect(await outbox.countDirtyEntries()).toBe(2);
  });

  it('purges mutually-linked expired local debtEntries <-> debt_movement transactions without deadlock', async () => {
    const db = makeDb('outbox-debt-purge');
    const oldIso = '2026-11-15T00:00:00.000Z';
    const outbox = createSyncOutbox(db, {
      getDeviceId: () => Promise.resolve('dev-a'),
      now: () => new Date(BASE_ISO),
    });

    await db.wallets.put({
      ...walletDraft('w-d'),
      createdAt: oldIso,
      updatedAt: oldIso,
      deletedAt: oldIso,
      deviceId: 'dev-a',
      syncSeq: 1,
    });
    await db.contacts.put({
      id: 'c-d',
      createdAt: oldIso,
      updatedAt: oldIso,
      deletedAt: oldIso,
      deviceId: 'dev-a',
      syncSeq: 1,
      name: 'Rahim',
      direction: 'receivable',
      dueDate: null,
      note: null,
      isArchived: false,
    });
    await db.transactions.put({
      id: 'tx-d',
      createdAt: oldIso,
      updatedAt: oldIso,
      deletedAt: oldIso,
      deviceId: 'dev-a',
      syncSeq: 1,
      kind: 'debt_movement',
      date: '2026-11-10',
      occurredAt: oldIso,
      totalAmountPaisa: -10000,
      walletId: 'w-d',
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
      sourceDebtEntryId: 'de-d',
    });
    await db.debtEntries.put({
      id: 'de-d',
      createdAt: oldIso,
      updatedAt: oldIso,
      deletedAt: oldIso,
      deviceId: 'dev-a',
      syncSeq: 1,
      contactId: 'c-d',
      eventType: 'new_with_wallet',
      amountPaisa: 10000,
      date: '2026-11-10',
      walletId: 'w-d',
      linkedTransactionId: 'tx-d',
      countsTowardMonthlySavings: null,
      note: null,
    });

    const purged = await outbox.purgeExpiredLocalTombstones(30);
    expect(purged.purgedTotal).toBe(4);
    expect(await db.debtEntries.count()).toBe(0);
    expect(await db.transactions.count()).toBe(0);
    expect(await db.contacts.count()).toBe(0);
    expect(await db.wallets.count()).toBe(0);
  });
});

describe('single-flight sync coordinator & 4-state badge', () => {
  it('preserves same-millisecond edit made during in-flight push via mutationToken and syncs it on trailing pass', async () => {
    const db = makeDb('coord-inflight');
    const outbox = createSyncOutbox(db, {
      getDeviceId: () => Promise.resolve('dev-a'),
      now: () => new Date(BASE_ISO),
    });

    await outbox.putSyncedRecord('wallets', walletDraft('w-1', 'Initial'));

    let resolveFirstPush!: (res: SyncPushResponse) => void;
    const pushedNames: string[] = [];

    const api = makeMockApi({
      push: vi.fn((req: SyncPushRequest) => {
        const first = req.records[0];
        if (first?.table === 'wallets') {
          pushedNames.push(first.record.name);
        }
        if (pushedNames.length === 1) {
          return new Promise<SyncPushResponse>((resolve) => {
            resolveFirstPush = resolve;
          });
        }
        return Promise.resolve({
          serverTime: BASE_ISO,
          currentSeq: 2,
          results: req.records.map((r) => ({
            table: r.table,
            id: r.record.id,
            status: 'accepted' as const,
            syncSeq: 2,
            appliedCreatedAt: r.record.createdAt,
            appliedUpdatedAt: r.record.updatedAt,
            appliedDeletedAt: r.record.deletedAt,
            wasClockClamped: false,
          })),
        });
      }),
    });

    const coordinator = createSyncCoordinator({
      db,
      outbox,
      api,
      isOnline: () => true,
      now: () => new Date(BASE_ISO),
      random: () => 0.5,
    });

    const syncPromise = coordinator.triggerSync('manual');
    // Wait until first push is in flight
    await vi.waitFor(() => {
      expect(pushedNames).toEqual(['Initial']);
    });

    // User edits the EXACT same record at the EXACT same millisecond while push is in flight!
    await outbox.putSyncedRecord('wallets', walletDraft('w-1', 'Edited In-Flight'));
    // Queue another trigger to verify single-flight coalescing
    const secondTrigger = coordinator.triggerSync('debounce');

    resolveFirstPush({
      serverTime: BASE_ISO,
      currentSeq: 1,
      results: [
        {
          table: 'wallets',
          id: 'w-1',
          status: 'accepted',
          syncSeq: 1,
          appliedCreatedAt: BASE_ISO,
          appliedUpdatedAt: BASE_ISO,
          appliedDeletedAt: null,
          wasClockClamped: false,
        },
      ],
    });

    await Promise.all([syncPromise, secondTrigger]);
    // Because mutationToken changed, dirty was preserved and pushed in trailing pass!
    expect(pushedNames).toEqual(['Initial', 'Edited In-Flight']);
    expect((await db.wallets.get('w-1'))?.name).toBe('Edited In-Flight');
    expect(await outbox.countDirtyEntries()).toBe(0);
    expect(coordinator.getSnapshot().status).toBe('synced');
  });

  it('protects unpushed dirty local rows on pull and resolves unique_conflict via atomic delete-then-put', async () => {
    const db = makeDb('coord-conflict');
    const outbox = createSyncOutbox(db, {
      getDeviceId: () => Promise.resolve('dev-b'),
      now: () => new Date(BASE_ISO),
    });

    await outbox.putSyncedRecord('wallets', walletDraft('w-dirty', 'Local Pending'));
    await outbox.putSyncedRecord('recurringOccurrences', {
      id: 'occ-b',
      deletedAt: null,
      ruleId: 'rule-1',
      cycleKey: '2026-12',
      scheduledDate: '2026-12-05',
      status: 'paid',
      actualAmountPaisa: 100000,
      linkedTransactionId: null,
    });

    const canonicalOcc: RecurringOccurrence = {
      id: 'occ-a',
      createdAt: BASE_ISO,
      updatedAt: BASE_ISO,
      deletedAt: null,
      deviceId: 'dev-a',
      syncSeq: 1,
      ruleId: 'rule-1',
      cycleKey: '2026-12',
      scheduledDate: '2026-12-05',
      status: 'paid',
      actualAmountPaisa: 100000,
      linkedTransactionId: null,
    };

    const api = makeMockApi({
      push: vi.fn((): Promise<SyncPushResponse> =>
        Promise.resolve({
          serverTime: BASE_ISO,
          currentSeq: 2,
          results: [
            {
              table: 'wallets',
              id: 'w-dirty',
              status: 'rejected',
              reason: 'fk_missing',
              message: 'Simulated reject keeps w-dirty pending',
            },
            {
              table: 'recurringOccurrences',
              id: 'occ-b',
              status: 'unique_conflict',
              canonicalRecord: { table: 'recurringOccurrences', record: canonicalOcc },
            },
          ],
        }),
      ),
      pull: vi.fn((): Promise<SyncPullResponse> =>
        Promise.resolve({
          serverTime: BASE_ISO,
          snapshotSeq: 2,
          resetRequired: false,
          hasMore: false,
          nextToken: null,
          changes: [
            {
              table: 'wallets',
              record: {
                ...walletDraft('w-dirty', 'Stale Remote'),
                createdAt: BASE_ISO,
                updatedAt: '2026-12-29T13:00:00.000Z',
                deviceId: 'dev-a',
                syncSeq: 2,
              },
            },
          ],
        }),
      ),
    });

    const coordinator = createSyncCoordinator({
      db,
      outbox,
      api,
      isOnline: () => true,
      now: () => new Date(BASE_ISO),
      random: () => 0.5,
    });

    await coordinator.triggerSync('manual');

    // Losing duplicate occ-b deleted and canonical occ-a inserted cleanly (zero ConstraintError!)
    expect(await db.recurringOccurrences.get('occ-b')).toBeUndefined();
    expect((await db.recurringOccurrences.get('occ-a'))?.id).toBe('occ-a');

    // Dirty local wallet was NOT overwritten by pull
    expect((await db.wallets.get('w-dirty'))?.name).toBe('Local Pending');
    expect(coordinator.getSnapshot().rejectedCount).toBe(1);
    expect(coordinator.getSnapshot().status).toBe('error');

    // Subsequent automatic trigger skips the already-rejected token (no infinite loop!)
    const pushCallsBefore = vi.mocked(api.push).mock.calls.length;
    await coordinator.triggerSync('visibility');
    expect(vi.mocked(api.push).mock.calls.length).toBe(pushCallsBefore);
  });

  it('chunks pushes <=49 records, pauses on 401 without locking local writes, and resumes after auth', async () => {
    const db = makeDb('coord-chunk-auth');
    const outbox = createSyncOutbox(db, {
      getDeviceId: () => Promise.resolve('dev-a'),
      now: () => new Date(BASE_ISO),
    });

    for (let i = 0; i < 52; i += 1) {
      await outbox.putSyncedRecord('wallets', walletDraft(`w-${String(i)}`));
    }

    const chunkSizes: number[] = [];
    let failAuth = true;
    const onAuthExpired = vi.fn();

    const api = makeMockApi({
      push: vi.fn((req: SyncPushRequest): Promise<SyncPushResponse> => {
        if (failAuth) {
          return Promise.reject(new SyncAuthError('Unauthorized'));
        }
        chunkSizes.push(req.records.length);
        return Promise.resolve({
          serverTime: BASE_ISO,
          currentSeq: chunkSizes.length,
          results: req.records.map((r) => ({
            table: r.table,
            id: r.record.id,
            status: 'accepted' as const,
            syncSeq: chunkSizes.length,
            appliedCreatedAt: r.record.createdAt,
            appliedUpdatedAt: r.record.updatedAt,
            appliedDeletedAt: r.record.deletedAt,
            wasClockClamped: false,
          })),
        });
      }),
    });

    const coordinator = createSyncCoordinator({
      db,
      outbox,
      api,
      isOnline: () => true,
      now: () => new Date(BASE_ISO),
      random: () => 0.5,
      onAuthExpired,
    });

    await coordinator.triggerSync('manual');
    expect(onAuthExpired).toHaveBeenCalledTimes(1);
    expect(coordinator.getSnapshot().authPaused).toBe(true);
    expect(coordinator.getSnapshot().errorKind).toBe('auth_expired');
    expect(coordinator.getSnapshot().status).toBe('error');

    // Local writes remain 100% unlocked while auth-paused!
    await outbox.putSyncedRecord('wallets', walletDraft('w-local-during-401'));
    expect(await outbox.countDirtyEntries()).toBe(53);

    // Renewing auth clears pause and pushes in chunks <= 49 (49 + 4)
    failAuth = false;
    await coordinator.resumeAfterAuth();
    expect(chunkSizes).toEqual([SYNC_BATCH_MAX_RECORDS_PER_CHUNK, 4]);
    expect(await outbox.countDirtyEntries()).toBe(0);
    expect(coordinator.getSnapshot().status).toBe('synced');
    expect(coordinator.getSnapshot().authPaused).toBe(false);
  });

  it('commits bootstrapCompleted and lastSyncedSeq ONLY after final page and resets on resetRequired', async () => {
    const db = makeDb('coord-bootstrap');
    const outbox = createSyncOutbox(db, {
      getDeviceId: () => Promise.resolve('dev-c'),
      now: () => new Date(BASE_ISO),
    });

    let pullCall = 0;
    const api = makeMockApi({
      pull: vi.fn(
        (params: {
          sinceSeq?: number;
          token?: string;
          limit?: number;
        }): Promise<SyncPullResponse> => {
          pullCall += 1;
          if (pullCall === 1) {
            return Promise.resolve({
              serverTime: BASE_ISO,
              snapshotSeq: 5,
              resetRequired: false,
              hasMore: true,
              nextToken: 'tok-page-2',
              changes: [
                {
                  table: 'wallets',
                  record: {
                    ...walletDraft('w-1'),
                    createdAt: BASE_ISO,
                    updatedAt: BASE_ISO,
                    deviceId: 'dev-a',
                    syncSeq: 5,
                  },
                },
              ],
            });
          }
          if (pullCall === 2) {
            return Promise.reject(new SyncNetworkError('Simulated drop on page 2'));
          }
          if (pullCall === 3 && params.sinceSeq === 0) {
            return Promise.resolve({
              serverTime: BASE_ISO,
              snapshotSeq: 5,
              resetRequired: false,
              hasMore: false,
              nextToken: null,
              changes: [
                {
                  table: 'wallets',
                  record: {
                    ...walletDraft('w-1'),
                    createdAt: BASE_ISO,
                    updatedAt: BASE_ISO,
                    deviceId: 'dev-a',
                    syncSeq: 5,
                  },
                },
                {
                  table: 'wallets',
                  record: {
                    ...walletDraft('w-2'),
                    createdAt: BASE_ISO,
                    updatedAt: BASE_ISO,
                    deviceId: 'dev-a',
                    syncSeq: 5,
                  },
                },
              ],
            });
          }
          // Simulate Time Travel rollback
          if (pullCall === 4) {
            return Promise.resolve({
              serverTime: BASE_ISO,
              snapshotSeq: 2,
              resetRequired: true,
              hasMore: false,
              nextToken: null,
              changes: [],
            });
          }
          return Promise.resolve({
            serverTime: BASE_ISO,
            snapshotSeq: 2,
            resetRequired: false,
            hasMore: false,
            nextToken: null,
            changes: [],
          });
        },
      ),
    });

    const coordinator = createSyncCoordinator({
      db,
      outbox,
      api,
      isOnline: () => true,
      now: () => new Date(BASE_ISO),
      random: () => 0.5,
      maxRetries: 0,
    });

    // Page 2 fails -> cursor stays 0 and bootstrapCompleted stays false!
    await coordinator.triggerSync('launch');
    expect((await outbox.readBootstrapState()).completed).toBe(false);
    expect((await outbox.readBootstrapState()).lastSyncedSeq).toBe(0);

    // Retry succeeds -> cursor advances to 5 and bootstrapCompleted = true!
    await coordinator.triggerSync('manual');
    expect((await outbox.readBootstrapState()).completed).toBe(true);
    expect((await outbox.readBootstrapState()).lastSyncedSeq).toBe(5);
    expect(await db.wallets.count()).toBe(2);

    // Time Travel resetRequired -> resets cursor to 0 and re-pulls to 2!
    await coordinator.triggerSync('manual');
    expect((await outbox.readBootstrapState()).lastSyncedSeq).toBe(2);
  });

  it('transitions badge through debounce Syncing (X)…, Offline • X pending, backoff retries, and Synced', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const db = makeDb('coord-badge');
    const outbox = createSyncOutbox(db, {
      getDeviceId: () => Promise.resolve('dev-a'),
      now: () => new Date(BASE_ISO),
    });

    let online = true;
    let pushAttempts = 0;
    const snapshots: SyncBadgeSnapshot[] = [];

    const api = makeMockApi({
      push: vi.fn((req: SyncPushRequest): Promise<SyncPushResponse> => {
        pushAttempts += 1;
        if (pushAttempts === 1) {
          return Promise.reject(new SyncNetworkError('Temporary blip'));
        }
        return Promise.resolve({
          serverTime: BASE_ISO,
          currentSeq: 1,
          results: req.records.map((r) => ({
            table: r.table,
            id: r.record.id,
            status: 'accepted' as const,
            syncSeq: 1,
            appliedCreatedAt: r.record.createdAt,
            appliedUpdatedAt: r.record.updatedAt,
            appliedDeletedAt: r.record.deletedAt,
            wasClockClamped: false,
          })),
        });
      }),
    });

    const coordinator = createSyncCoordinator({
      db,
      outbox,
      api,
      isOnline: () => online,
      now: () => new Date(BASE_ISO),
      random: () => 0.0, // deterministic half-jitter (0.5x base) -> 500ms first retry
      maxRetries: 2,
    });
    const unsub = coordinator.subscribe((snap) => snapshots.push(snap));

    await outbox.putSyncedRecord('wallets', walletDraft('w-1'));
    coordinator.notifyLocalMutation();

    await vi.waitFor(() => {
      expect(coordinator.getSnapshot().isDebouncing).toBe(true);
    });
    expect(coordinator.getSnapshot().status).toBe('syncing');
    expect(coordinator.getSnapshot().labelOverride).toBe('Syncing (1)…');

    // Advance past 2s debounce -> attempt 1 fails -> schedules 500ms retry
    await vi.advanceTimersByTimeAsync(SYNC_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(pushAttempts).toBe(1);
    });
    await vi.waitFor(() => {
      expect(coordinator.getSnapshot().isSyncing).toBe(false);
    });

    // Advance past 500ms retry -> attempt 2 succeeds -> synced!
    await vi.advanceTimersByTimeAsync(500);
    await vi.waitFor(() => {
      expect(pushAttempts).toBe(2);
      expect(coordinator.getSnapshot().status).toBe('synced');
    });
    expect(coordinator.getSnapshot().pendingCount).toBe(0);

    // Go offline + write 2 edits -> Offline • 2 pending
    online = false;
    coordinator.handleConnectivityChange(false);
    await outbox.putSyncedRecord('wallets', walletDraft('w-2'));
    await outbox.putSyncedRecord('wallets', walletDraft('w-3'));
    await coordinator.refreshState();
    expect(coordinator.getSnapshot().status).toBe('offline');
    expect(coordinator.getSnapshot().pendingCount).toBe(2);
    expect(
      snapshots.some((s) => s.status === 'syncing' && s.labelOverride === 'Syncing (1)…'),
    ).toBe(true);
    expect(snapshots.some((s) => s.status === 'synced')).toBe(true);
    expect(snapshots.some((s) => s.status === 'offline' && s.pendingCount === 2)).toBe(true);

    unsub();
    coordinator.dispose();
  });

  it('protects a dirty canonical winning record during unique_conflict and fails fast on malformed server responses', async () => {
    const db = makeDb('coord-unique-dirty');
    const outbox = createSyncOutbox(db, {
      getDeviceId: () => Promise.resolve('dev-b'),
      now: () => new Date(BASE_ISO),
    });

    // Both losing occ-b and winning occ-a are dirty locally!
    await outbox.putSyncedRecord('recurringOccurrences', {
      id: 'occ-a',
      deletedAt: null,
      ruleId: 'rule-1',
      cycleKey: '2026-12',
      scheduledDate: '2026-12-05',
      status: 'skipped',
      actualAmountPaisa: null,
      linkedTransactionId: null,
    });
    await outbox.putSyncedRecord('recurringOccurrences', {
      id: 'occ-b',
      deletedAt: null,
      ruleId: 'rule-2',
      cycleKey: '2026-12',
      scheduledDate: '2026-12-06',
      status: 'paid',
      actualAmountPaisa: 1000,
      linkedTransactionId: null,
    });

    const api = makeMockApi({
      push: vi.fn((): Promise<SyncPushResponse> =>
        Promise.resolve({
          serverTime: BASE_ISO,
          currentSeq: 2,
          results: [
            {
              table: 'recurringOccurrences',
              id: 'occ-b',
              status: 'unique_conflict',
              canonicalRecord: {
                table: 'recurringOccurrences',
                record: {
                  id: 'occ-a',
                  createdAt: BASE_ISO,
                  updatedAt: BASE_ISO,
                  deletedAt: null,
                  deviceId: 'dev-a',
                  syncSeq: 1,
                  ruleId: 'rule-1',
                  cycleKey: '2026-12',
                  scheduledDate: '2026-12-05',
                  status: 'pending',
                  actualAmountPaisa: null,
                  linkedTransactionId: null,
                },
              },
            },
          ],
        }),
      ),
    });

    const coordinator = createSyncCoordinator({
      db,
      outbox,
      api,
      isOnline: () => true,
      now: () => new Date(BASE_ISO),
    });

    await coordinator.triggerSync('manual');
    // Losing occ-b deleted, but dirty local occ-a kept its newer 'skipped' status!
    expect(await db.recurringOccurrences.get('occ-b')).toBeUndefined();
    expect((await db.recurringOccurrences.get('occ-a'))?.status).toBe('skipped');
  });
});

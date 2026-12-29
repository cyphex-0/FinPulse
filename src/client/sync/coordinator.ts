import { ZodError } from 'zod';
import { SYNC_ENTITY_ORDER, type SyncEntityName } from '../../shared/constants';
import {
  SYNC_BATCH_MAX_RECORDS_PER_CHUNK,
  SYNC_DEBOUNCE_MS,
  SYNC_DEFAULT_PULL_PAGE_SIZE,
  type SyncBadgeSnapshot,
  type SyncBootstrapState,
  type SyncErrorKind,
  type SyncPushOutcome,
  type SyncPushRecord,
} from '../../shared/sync';
import type { FinPulseDatabase } from '../db';
import { LOCAL_STATE_KEYS } from '../storage/local-state';
import { SyncAuthError, SyncHttpError, SyncNetworkError, type SyncApiClient } from './api-types';
import {
  getDexieTable,
  isDirtyOutboxEntry,
  makeDirtyKey,
  type DirtyOutboxEntry,
  type HydratedDirtyEntry,
  type SyncOutbox,
} from './outbox';

export type SyncTrigger = 'launch' | 'online' | 'visibility' | 'debounce' | 'manual';

export interface SyncCoordinatorOptions {
  db: FinPulseDatabase;
  outbox: SyncOutbox;
  api: SyncApiClient;
  isOnline: () => boolean;
  now?: () => Date;
  random?: () => number;
  debounceMs?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  maxRetries?: number;
  pullPageSize?: number;
  onAuthExpired?: () => void;
}

export interface SyncCoordinator {
  getSnapshot: () => SyncBadgeSnapshot;
  subscribe: (listener: (snapshot: SyncBadgeSnapshot) => void) => () => void;
  refreshState: () => Promise<SyncBadgeSnapshot>;
  triggerSync: (trigger?: SyncTrigger) => Promise<void>;
  notifyLocalMutation: () => void;
  handleConnectivityChange: (online: boolean) => void;
  resumeAfterAuth: () => Promise<void>;
  dispose: () => void;
}

const DEFAULT_BACKOFF_BASE_MS = 1000;
const DEFAULT_BACKOFF_MAX_MS = 30_000;
const DEFAULT_MAX_RETRIES = 3;

function formatLastSynced(iso: string | null): string {
  if (iso === null) {
    return 'Never synced yet';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Recently synced';
  }
  return `Last synced ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

async function deleteUniqueConflictTwin(
  db: FinPulseDatabase,
  incoming: SyncPushRecord,
): Promise<boolean> {
  if (incoming.table === 'monthlyGoals') {
    const existing = await db.monthlyGoals
      .where('monthKey')
      .equals(incoming.record.monthKey)
      .first();
    if (existing !== undefined && existing.id !== incoming.record.id) {
      const dirty = await db.localState.get(makeDirtyKey('monthlyGoals', existing.id));
      if (dirty !== undefined) {
        return false; // Local dirty twin stays until push reconciles it.
      }
      await db.monthlyGoals.delete(existing.id);
    }
    return true;
  }

  if (incoming.table === 'recurringOccurrences') {
    const existing = await db.recurringOccurrences
      .where('[ruleId+cycleKey]')
      .equals([incoming.record.ruleId, incoming.record.cycleKey])
      .first();
    if (existing !== undefined && existing.id !== incoming.record.id) {
      const dirty = await db.localState.get(makeDirtyKey('recurringOccurrences', existing.id));
      if (dirty !== undefined) {
        return false;
      }
      await db.recurringOccurrences.delete(existing.id);
    }
    return true;
  }

  if (
    incoming.table === 'transactions' &&
    incoming.record.recurringRuleId !== null &&
    incoming.record.recurringCycleKey !== null
  ) {
    const existing = await db.transactions
      .where('[recurringRuleId+recurringCycleKey]')
      .equals([incoming.record.recurringRuleId, incoming.record.recurringCycleKey])
      .first();
    if (existing !== undefined && existing.id !== incoming.record.id) {
      const dirty = await db.localState.get(makeDirtyKey('transactions', existing.id));
      if (dirty !== undefined) {
        return false;
      }
      await db.transactions.delete(existing.id);
    }
    return true;
  }

  return true;
}

function getAllSyncedTables(db: FinPulseDatabase) {
  return SYNC_ENTITY_ORDER.map((name) => getDexieTable(db, name));
}

function makeOrderIndex(table: SyncEntityName): number {
  return SYNC_ENTITY_ORDER.indexOf(table);
}

export function createSyncCoordinator(options: SyncCoordinatorOptions): SyncCoordinator {
  const {
    db,
    outbox,
    api,
    isOnline,
    now = () => new Date(),
    random = () => Math.random(),
    debounceMs = SYNC_DEBOUNCE_MS,
    backoffBaseMs = DEFAULT_BACKOFF_BASE_MS,
    backoffMaxMs = DEFAULT_BACKOFF_MAX_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    pullPageSize = SYNC_DEFAULT_PULL_PAGE_SIZE,
    onAuthExpired,
  } = options;

  let disposed = false;
  let online = isOnline();
  let isSyncing = false;
  let isDebouncing = false;
  let authPaused = false;
  let pendingCount = 0;
  let rejectedCount = 0;
  let lastSyncedAt: string | null = null;
  let lastSyncedSeq = 0;
  let errorKind: SyncErrorKind = null;
  let errorMessage: string | null = null;
  let retryAttempt = 0;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let inFlightPromise: Promise<void> | null = null;
  let rerunTrigger: SyncTrigger | null = null;

  const bootstrap: SyncBootstrapState = {
    completed: false,
    isBootstrapping: false,
    fetchedCount: 0,
    currentTable: null,
  };

  const listeners = new Set<(snapshot: SyncBadgeSnapshot) => void>();

  function buildSnapshot(): SyncBadgeSnapshot {
    let status: SyncBadgeSnapshot['status'];
    let labelOverride: string | undefined;
    let detailText: string;

    if (!online) {
      status = 'offline';
      detailText =
        pendingCount > 0
          ? `Offline • ${String(pendingCount)} change${pendingCount === 1 ? '' : 's'} queued locally. ${formatLastSynced(lastSyncedAt)}.`
          : `Offline — local reads and writes remain available. ${formatLastSynced(lastSyncedAt)}.`;
    } else if (isSyncing) {
      status = 'syncing';
      if (bootstrap.isBootstrapping && bootstrap.fetchedCount > 0) {
        labelOverride = `Restoring (${String(bootstrap.fetchedCount)})…`;
        detailText = `Restoring cloud history (${String(bootstrap.fetchedCount)} records loaded)…`;
      } else {
        detailText = 'Syncing changes with the cloud…';
      }
    } else if (authPaused) {
      status = 'error';
      labelOverride = 'Re-auth needed';
      detailText = 'Cloud session expired. Tap to sign in again — local access stays unlocked.';
    } else if (errorKind === 'network' || errorKind === 'server') {
      status = 'error';
      labelOverride = 'Sync Error — Tap to Retry';
      detailText = errorMessage ?? 'Sync failed. Tap to retry.';
    } else if (rejectedCount > 0) {
      status = 'error';
      labelOverride = `Sync Error (${String(rejectedCount)})`;
      detailText = `${String(rejectedCount)} item${rejectedCount === 1 ? '' : 's'} could not sync. Tap to review or retry.`;
    } else if (isDebouncing && pendingCount > 0) {
      status = 'syncing';
      labelOverride = `Syncing (${String(pendingCount)})…`;
      detailText = `${String(pendingCount)} pending change${pendingCount === 1 ? '' : 's'} — syncing shortly…`;
    } else {
      status = 'synced';
      detailText =
        pendingCount > 0
          ? `${String(pendingCount)} pending change${pendingCount === 1 ? '' : 's'}. ${formatLastSynced(lastSyncedAt)}.`
          : `All changes synced. ${formatLastSynced(lastSyncedAt)}.`;
    }

    return {
      status,
      pendingCount,
      ...(labelOverride !== undefined ? { labelOverride } : {}),
      detailText,
      isOnline: online,
      isSyncing,
      isDebouncing,
      authPaused,
      lastSyncedAt,
      lastSyncedSeq,
      errorKind,
      errorMessage,
      rejectedCount,
      bootstrap: { ...bootstrap },
    };
  }

  function emit(): void {
    if (disposed) {
      return;
    }
    const snap = buildSnapshot();
    for (const listener of listeners) {
      listener(snap);
    }
  }

  function clearDebounceTimer(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    isDebouncing = false;
  }

  function clearRetryTimer(): void {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  async function refreshCountsAndBootstrap(): Promise<void> {
    const [dirtyCount, rejCount, boot] = await Promise.all([
      outbox.countDirtyEntries(),
      outbox.countRejectedEntries(),
      outbox.readBootstrapState(),
    ]);
    pendingCount = dirtyCount;
    rejectedCount = rejCount;
    lastSyncedSeq = boot.lastSyncedSeq;
    lastSyncedAt = boot.lastSyncedAt;
    bootstrap.completed = boot.completed;
  }

  async function applyPushOutcomes(
    pushedByKey: ReadonlyMap<string, HydratedDirtyEntry>,
    outcomes: readonly SyncPushOutcome[],
  ): Promise<void> {
    const involvedTables = [
      ...new Set([
        ...outcomes.map((o) => o.table),
        ...outcomes.flatMap((o) =>
          o.status === 'stale_conflict' || o.status === 'unique_conflict'
            ? [o.canonicalRecord.table]
            : [],
        ),
        // Allow cleaning up an orphaned auto_deduct tx if a remote `skipped` occurrence wins.
        ...(outcomes.some(
          (o) => o.status === 'unique_conflict' && o.table === 'recurringOccurrences',
        )
          ? (['transactions'] as const)
          : []),
      ]),
    ].map((t) => getDexieTable(db, t));

    const nowIso = now().toISOString();

    await db.transaction('rw', [...involvedTables, db.localState], async () => {
      for (const outcome of outcomes) {
        const key = `${outcome.table}:${outcome.id}`;
        const pushed = pushedByKey.get(key);
        if (pushed === undefined) {
          continue;
        }
        const dirtyKey = makeDirtyKey(outcome.table, outcome.id);
        const currentDirtyEntry = await db.localState.get(dirtyKey);
        const rawDirtyValue = currentDirtyEntry?.value;
        const currentDirty = isDirtyOutboxEntry(rawDirtyValue) ? rawDirtyValue : undefined;

        // Protect any edit made while the push was in flight (even at the same millisecond).
        if (currentDirty === undefined || currentDirty.mutationToken !== pushed.mutationToken) {
          continue;
        }

        if (outcome.status === 'accepted') {
          const table = getDexieTable(db, outcome.table);
          const localRow = await table.get(outcome.id);
          if (localRow !== undefined) {
            const patched = {
              ...localRow,
              syncSeq: outcome.syncSeq,
              ...(outcome.wasClockClamped
                ? {
                    createdAt: outcome.appliedCreatedAt,
                    updatedAt: outcome.appliedUpdatedAt,
                    deletedAt: outcome.appliedDeletedAt,
                  }
                : {}),
            };
            await table.put(patched);
          }
          await db.localState.delete(dirtyKey);
          continue;
        }

        if (outcome.status === 'stale_conflict') {
          const canonical = outcome.canonicalRecord;
          await getDexieTable(db, canonical.table).put(canonical.record);
          await db.localState.delete(dirtyKey);
          continue;
        }

        if (outcome.status === 'unique_conflict') {
          const canonical = outcome.canonicalRecord;
          // Cross-device Skip vs. Auto-Deduct race safeguard:
          // If remote `skipped` occurrence wins while local losing occurrence had linked an
          // auto-deducted transaction just accepted in D1, soft-delete that orphan tx and queue
          // a trailing push so D1 and all devices converge cleanly to the skipped state.
          if (
            outcome.table === 'recurringOccurrences' &&
            canonical.table === 'recurringOccurrences' &&
            canonical.record.status === 'skipped'
          ) {
            const losingOcc = await db.recurringOccurrences.get(outcome.id);
            if (
              losingOcc?.linkedTransactionId !== null &&
              losingOcc?.linkedTransactionId !== undefined
            ) {
              const orphanTx = await db.transactions.get(losingOcc.linkedTransactionId);
              if (
                orphanTx !== undefined &&
                orphanTx.deletedAt === null &&
                orphanTx.recurringRuleId === canonical.record.ruleId &&
                orphanTx.recurringCycleKey === canonical.record.cycleKey
              ) {
                const orphanUpdatedAt = new Date(
                  Math.max(Date.parse(nowIso), Date.parse(orphanTx.updatedAt) + 1),
                ).toISOString();
                const updatedOrphan = {
                  ...orphanTx,
                  deletedAt: orphanUpdatedAt,
                  updatedAt: orphanUpdatedAt,
                };
                await db.transactions.put(updatedOrphan);
                await db.localState.put({
                  key: makeDirtyKey('transactions', orphanTx.id),
                  value: {
                    table: 'transactions',
                    id: orphanTx.id,
                    updatedAt: orphanUpdatedAt,
                    mutationToken: crypto.randomUUID(),
                  },
                  updatedAt: orphanUpdatedAt,
                });
                rerunTrigger = rerunTrigger ?? 'online';
              }
            }
          }

          // Atomic delete-losing-UUID -> put-canonical prevents IndexedDB ConstraintError.
          // Never overwrite an unpushed dirty edit sitting on the canonical winning UUID.
          await getDexieTable(db, outcome.table).delete(outcome.id);
          const canonicalDirty = await db.localState.get(
            makeDirtyKey(canonical.table, canonical.record.id),
          );
          if (canonicalDirty === undefined) {
            await getDexieTable(db, canonical.table).put(canonical.record);
          }
          await db.localState.delete(dirtyKey);
          continue;
        }

        // Poison-pill rejection: keep local row intact, tag mutationToken so auto-triggers skip looping.
        const updatedDirty: DirtyOutboxEntry = {
          ...currentDirty,
          rejectedToken: currentDirty.mutationToken,
          rejectedReason: outcome.reason,
          rejectedMessage: outcome.message,
        };
        await db.localState.put({
          key: dirtyKey,
          value: updatedDirty,
          updatedAt: nowIso,
        });
      }
    });
  }

  async function applyPullPage(changes: readonly SyncPushRecord[]): Promise<void> {
    if (changes.length === 0) {
      return;
    }
    const sortedChanges = [...changes].sort(
      (a, b) => makeOrderIndex(a.table) - makeOrderIndex(b.table),
    );
    const syncedTables = getAllSyncedTables(db);

    await db.transaction('rw', [...syncedTables, db.localState], async () => {
      for (const change of sortedChanges) {
        const dirtyKey = makeDirtyKey(change.table, change.record.id);
        const existingDirty = await db.localState.get(dirtyKey);
        if (existingDirty !== undefined) {
          // Never overwrite unpushed dirty local rows with remote pulls.
          continue;
        }
        const canInsert = await deleteUniqueConflictTwin(db, change);
        if (!canInsert) {
          continue;
        }
        await getDexieTable(db, change.table).put(change.record);
      }
    });
  }

  function scheduleBackoffRetry(): void {
    if (disposed || !online || authPaused || retryAttempt >= maxRetries) {
      return;
    }
    retryAttempt += 1;
    const rawCap = Math.min(backoffMaxMs, backoffBaseMs * 2 ** (retryAttempt - 1));
    // Deterministic half-jitter in [0.5 * cap, 1.0 * cap)
    const clampedRand = Math.max(0, Math.min(0.999999, random()));
    const delayMs = Math.round(rawCap * (0.5 + 0.5 * clampedRand));

    clearRetryTimer();
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void triggerSync('online');
    }, delayMs);
  }

  async function runOnce(trigger: SyncTrigger): Promise<void> {
    online = isOnline();
    try {
      await refreshCountsAndBootstrap();
    } catch (err) {
      errorKind = 'server';
      errorMessage = err instanceof Error ? err.message : 'Unable to read local sync state.';
      isSyncing = false;
      emit();
      return;
    }

    if (!online) {
      isSyncing = false;
      emit();
      return;
    }
    if (authPaused && trigger !== 'manual') {
      emit();
      return;
    }
    if (trigger === 'manual') {
      retryAttempt = 0;
      clearRetryTimer();
    }

    isSyncing = true;
    errorKind = null;
    errorMessage = null;
    emit();

    try {
      // 1. Push Phase (sorted parent-before-child BEFORE chunking <=49 records)
      const includeRejected = trigger === 'manual';
      const dirtyEntries = await outbox.listDirtyEntries({ includeRejected });
      for (let i = 0; i < dirtyEntries.length; i += SYNC_BATCH_MAX_RECORDS_PER_CHUNK) {
        const chunk = dirtyEntries.slice(i, i + SYNC_BATCH_MAX_RECORDS_PER_CHUNK);
        const pushedByKey = new Map<string, HydratedDirtyEntry>();
        for (const entry of chunk) {
          pushedByKey.set(`${entry.table}:${entry.id}`, entry);
        }
        const pushResponse = await api.push({
          records: chunk.map((c) => c.record),
        });
        await applyPushOutcomes(pushedByKey, pushResponse.results);
      }

      // 2. Pull Phase (snapshot-bounded indexed (syncSeq, id) pagination)
      let sinceSeq = (await outbox.readBootstrapState()).lastSyncedSeq;
      let token: string | null = null;
      let didReset = false;
      let isBootstrapping = !bootstrap.completed;

      if (isBootstrapping) {
        bootstrap.isBootstrapping = true;
        bootstrap.fetchedCount = 0;
        bootstrap.currentTable = null;
        emit();
      }

      let finalSnapshotSeq = sinceSeq;
      let pulling = true;
      while (pulling) {
        const page = await api.pull(
          token !== null ? { token, limit: pullPageSize } : { sinceSeq, limit: pullPageSize },
        );

        if (page.resetRequired && !didReset) {
          didReset = true;
          sinceSeq = 0;
          token = null;
          isBootstrapping = true;
          bootstrap.isBootstrapping = true;
          bootstrap.fetchedCount = 0;
          await db.localState.put({
            key: LOCAL_STATE_KEYS.lastSyncedSeq,
            value: 0,
            updatedAt: now().toISOString(),
          });
          emit();
          continue;
        }

        await applyPullPage(page.changes);
        finalSnapshotSeq = page.snapshotSeq;

        if (isBootstrapping && page.changes.length > 0) {
          bootstrap.fetchedCount += page.changes.length;
          const lastChange = page.changes[page.changes.length - 1];
          bootstrap.currentTable = lastChange?.table ?? null;
          emit();
        }

        if (!page.hasMore || page.nextToken === null) {
          pulling = false;
        } else {
          token = page.nextToken;
        }
      }

      // Commit cursor + bootstrap completion atomically ONLY after final page succeeds.
      const completedAt = now().toISOString();
      await db.localState.bulkPut([
        { key: LOCAL_STATE_KEYS.lastSyncedSeq, value: finalSnapshotSeq, updatedAt: completedAt },
        { key: LOCAL_STATE_KEYS.lastSyncedAt, value: completedAt, updatedAt: completedAt },
        { key: LOCAL_STATE_KEYS.bootstrapCompleted, value: true, updatedAt: completedAt },
      ]);

      retryAttempt = 0;
      clearRetryTimer();
      authPaused = false;
      bootstrap.isBootstrapping = false;
      bootstrap.currentTable = null;
      await refreshCountsAndBootstrap();

      if (rejectedCount > 0) {
        errorKind = 'rejected';
        errorMessage = `${String(rejectedCount)} item${rejectedCount === 1 ? '' : 's'} rejected by server constraints.`;
      }
    } catch (err) {
      bootstrap.isBootstrapping = false;
      bootstrap.currentTable = null;
      try {
        await refreshCountsAndBootstrap();
      } catch {
        // Keep previously observed counts if IndexedDB is temporarily unavailable.
      }

      if (err instanceof SyncAuthError) {
        authPaused = true;
        errorKind = 'auth_expired';
        errorMessage = err.message;
        clearDebounceTimer();
        clearRetryTimer();
        onAuthExpired?.();
      } else if (err instanceof SyncNetworkError) {
        errorKind = 'network';
        errorMessage = err.message;
        scheduleBackoffRetry();
      } else if (err instanceof SyncHttpError) {
        errorKind = 'server';
        errorMessage = err.message;
        if (err.status >= 500) {
          scheduleBackoffRetry();
        }
      } else if (err instanceof ZodError) {
        // Schema mismatch is non-transient; fail fast instead of retrying in a loop.
        errorKind = 'server';
        errorMessage = 'Sync server returned an unexpected response format.';
      } else {
        errorKind = 'server';
        errorMessage = err instanceof Error ? err.message : 'Unexpected sync error.';
        scheduleBackoffRetry();
      }
    } finally {
      isSyncing = false;
      emit();
    }
  }

  function triggerSync(trigger: SyncTrigger = 'manual'): Promise<void> {
    if (disposed) {
      return Promise.resolve();
    }
    if (trigger !== 'debounce') {
      clearDebounceTimer();
    }
    if (inFlightPromise !== null) {
      // Upgrade coalesced trigger to manual if caller explicitly tapped Sync Now.
      rerunTrigger = trigger === 'manual' ? 'manual' : (rerunTrigger ?? trigger);
      return inFlightPromise;
    }

    const isDisposed = () => disposed;
    const takeRerunTrigger = (): SyncTrigger | null => {
      const next = rerunTrigger;
      rerunTrigger = null;
      return next;
    };

    inFlightPromise = (async () => {
      let currentTrigger: SyncTrigger | null = trigger;
      while (currentTrigger !== null && !isDisposed()) {
        rerunTrigger = null;
        await runOnce(currentTrigger);
        currentTrigger = takeRerunTrigger();
        if (currentTrigger !== null && authPaused && currentTrigger !== 'manual') {
          break;
        }
      }
    })().finally(() => {
      inFlightPromise = null;
    });

    return inFlightPromise;
  }

  function notifyLocalMutation(): void {
    if (disposed) {
      return;
    }
    online = isOnline();
    void refreshCountsAndBootstrap()
      .then(() => {
        if (disposed) {
          return;
        }
        // Avoid scheduling a stale debounce timer if an in-flight sync already flushed everything.
        if (pendingCount === 0) {
          clearDebounceTimer();
          emit();
          return;
        }
        if (!online || authPaused) {
          clearDebounceTimer();
          emit();
          return;
        }
        clearDebounceTimer();
        isDebouncing = true;
        emit();
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          isDebouncing = false;
          void triggerSync('debounce');
        }, debounceMs);
      })
      .catch(() => {
        // Non-fatal: next trigger will refresh counts.
      });
  }

  function handleConnectivityChange(nextOnline: boolean): void {
    if (disposed) {
      return;
    }
    online = nextOnline;
    if (!nextOnline) {
      clearDebounceTimer();
      clearRetryTimer();
      void refreshCountsAndBootstrap()
        .then(() => {
          if (!disposed) {
            emit();
          }
        })
        .catch(() => {
          if (!disposed) {
            emit();
          }
        });
      return;
    }
    retryAttempt = 0;
    clearRetryTimer();
    void triggerSync('online');
  }

  async function resumeAfterAuth(): Promise<void> {
    authPaused = false;
    errorKind = null;
    errorMessage = null;
    retryAttempt = 0;
    clearRetryTimer();
    await triggerSync('manual');
  }

  return {
    getSnapshot: buildSnapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async refreshState() {
      online = isOnline();
      await refreshCountsAndBootstrap();
      const snap = buildSnapshot();
      emit();
      return snap;
    },
    triggerSync,
    notifyLocalMutation,
    handleConnectivityChange,
    resumeAfterAuth,
    dispose() {
      disposed = true;
      clearDebounceTimer();
      clearRetryTimer();
      listeners.clear();
    },
  };
}

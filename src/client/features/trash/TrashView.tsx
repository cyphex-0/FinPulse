import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../auth/auth-context';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { formatLocalDateDisplay, formatShortDateTime } from '../../components/date-format';
import {
  ChevronDownIcon,
  RefreshIcon,
  RotateCcwIcon,
  SplitIcon,
  TrashIcon,
} from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { useAccountingSnapshot, useQuickTemplates } from '../../hooks/useFinPulseData';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { readPendingCloudPurgeQueue } from '../../storage/pending-purge-queue';
import { createSyncApiClient } from '../../sync/api-client';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import {
  getPermanentDeleteRefsForGroup,
  groupTrashEntries,
  permanentlyDeleteTrashRefs,
  readLastAutoPurgeAt,
  restoreOtherTrashItem,
  restoreTrashGroup,
  runAutoPurgeSweep,
  TRASH_RETENTION_DAYS,
  type TrashOtherItem,
  type TrashTransactionGroup,
} from './trash-service';

function formatCountdown(daysRemaining: number): string {
  if (daysRemaining <= 0) {
    return 'Expires today';
  }
  return daysRemaining === 1 ? '1 day left' : `${String(daysRemaining)} days left`;
}

function countdownToneClass(daysRemaining: number): string {
  if (daysRemaining <= 3) {
    return 'border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]';
  }
  if (daysRemaining <= 7) {
    return 'border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] text-[var(--status-amber-fg)]';
  }
  return 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)]';
}

function formatGroupHeading(group: TrashTransactionGroup): string {
  const { primary, subCategory, contact, wallet, targetWallet } = group;
  if (primary.kind === 'transfer') {
    return `Transfer: ${wallet?.name ?? 'Wallet'} → ${targetWallet?.name ?? 'Wallet'}`;
  }
  if (primary.kind === 'balance_adjustment') {
    return `Balance Adjustment · ${wallet?.name ?? 'Wallet'}`;
  }
  if (primary.kind === 'debt_movement') {
    return `Debt Entry${contact ? ` · ${contact.name}` : ''}`;
  }
  if (primary.isSplit) {
    return `Split ${primary.kind === 'income' ? 'Income' : 'Expense'} (${String(group.splits.length)} lines)`;
  }
  return subCategory?.name ?? (primary.kind === 'income' ? 'Income' : 'Expense');
}

type PendingDeleteTarget =
  { kind: 'tx'; group: TrashTransactionGroup } | { kind: 'other'; item: TrashOtherItem };

export function TrashView() {
  const { data: snapshot, isLoaded } = useAccountingSnapshot();
  const { data: quickTemplates } = useQuickTemplates();
  const { nowMs } = usePreferences();
  const {
    state: { status: authStatus, isOnline },
  } = useAuth();

  const [lastCleanupAt, setLastCleanupAt] = useState<string | null>(null);
  const [pendingCloudCount, setPendingCloudCount] = useState(0);
  const [cleaning, setCleaning] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [otherExpanded, setOtherExpanded] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PendingDeleteTarget | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  const isAuthenticated = authStatus === 'authenticated';

  useEffect(() => {
    let active = true;
    const db = getAppDb();
    void Promise.all([readLastAutoPurgeAt(db), readPendingCloudPurgeQueue(db)]).then(
      ([lastIso, queue]) => {
        if (!active) {
          return;
        }
        setLastCleanupAt(lastIso);
        setPendingCloudCount(queue.length);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const listing = useMemo(
    () => groupTrashEntries(snapshot, nowMs, quickTemplates),
    [snapshot, nowMs, quickTemplates],
  );

  const handleRunCleanup = () => {
    if (cleaning) {
      return;
    }
    setCleaning(true);
    setFeedback(null);
    const db = getAppDb();
    void runAutoPurgeSweep(getDefaultSyncOutbox(), db, createSyncApiClient(), {
      isOnline,
      isAuthenticated,
      force: true,
    })
      .then((res) => {
        setLastCleanupAt(res.ranAtIso);
        setPendingCloudCount(res.pendingCloudRemaining);
        if (res.cloudError !== null) {
          setFeedback({
            kind: 'error',
            message: `Local cleanup removed ${String(res.localPurgedTotal)} expired item${res.localPurgedTotal === 1 ? '' : 's'}. Cloud cleanup deferred: ${res.cloudError}`,
          });
        } else {
          setFeedback({
            kind: 'ok',
            message: `Cleanup finished — removed ${String(res.localPurgedTotal)} local and ${String(res.cloudPurgedTotal)} cloud expired item${res.cloudPurgedTotal === 1 ? '' : 's'}.`,
          });
        }
      })
      .catch((err: unknown) => {
        setFeedback({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Unable to run Trash cleanup right now.',
        });
      })
      .finally(() => {
        setCleaning(false);
      });
  };

  const handleRestoreGroup = (group: TrashTransactionGroup) => {
    if (busyId !== null) {
      return;
    }
    setBusyId(group.primary.id);
    setFeedback(null);
    void restoreTrashGroup(getDefaultSyncOutbox(), getAppDb(), group)
      .then(async () => {
        setPendingCloudCount((await readPendingCloudPurgeQueue(getAppDb())).length);
        setFeedback({
          kind: 'ok',
          message:
            group.linkedFees.length > 0
              ? 'Transfer & linked fee restored and queued for sync.'
              : group.splits.length > 0
                ? 'Split receipt restored and queued for sync.'
                : 'Item restored and queued for sync.',
        });
      })
      .catch((err: unknown) => {
        setFeedback({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Unable to restore this item.',
        });
      })
      .finally(() => {
        setBusyId(null);
      });
  };

  const handleRestoreOther = (item: TrashOtherItem) => {
    if (busyId !== null) {
      return;
    }
    setBusyId(`${item.table}:${item.id}`);
    setFeedback(null);
    void restoreOtherTrashItem(getDefaultSyncOutbox(), getAppDb(), item)
      .then(async () => {
        setPendingCloudCount((await readPendingCloudPurgeQueue(getAppDb())).length);
        setFeedback({
          kind: 'ok',
          message: `Restored “${item.label}” and queued for sync.`,
        });
      })
      .catch((err: unknown) => {
        setFeedback({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Unable to restore this item.',
        });
      })
      .finally(() => {
        setBusyId(null);
      });
  };

  const handleConfirmPermanentDelete = () => {
    if (deleteTarget === null || busyId !== null) {
      return;
    }
    const target = deleteTarget;
    const refs =
      target.kind === 'tx'
        ? getPermanentDeleteRefsForGroup(target.group)
        : [{ table: target.item.table, id: target.item.id }];
    const actionKey =
      target.kind === 'tx' ? target.group.primary.id : `${target.item.table}:${target.item.id}`;

    setBusyId(actionKey);
    setDeleteTarget(null);
    setFeedback(null);

    void permanentlyDeleteTrashRefs(
      getDefaultSyncOutbox(),
      getAppDb(),
      createSyncApiClient(),
      refs,
      { isOnline, isAuthenticated },
    )
      .then(async (res) => {
        setPendingCloudCount((await readPendingCloudPurgeQueue(getAppDb())).length);
        if (res.cloudError !== null) {
          setFeedback({
            kind: 'error',
            message: `Deleted locally. Cloud removal queued until online: ${res.cloudError}`,
          });
        } else if (res.queuedForCloud > 0) {
          setFeedback({
            kind: 'ok',
            message:
              'Deleted permanently on this device. Cloud removal will finish automatically once online.',
          });
        } else {
          setFeedback({
            kind: 'ok',
            message: 'Deleted permanently.',
          });
        }
      })
      .catch((err: unknown) => {
        setFeedback({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Unable to delete item permanently.',
        });
      })
      .finally(() => {
        setBusyId(null);
      });
  };

  const deleteConfirmMessage = useMemo(() => {
    if (deleteTarget === null) {
      return '';
    }
    if (deleteTarget.kind === 'other') {
      return `Permanently delete ${deleteTarget.item.entityLabel} “${deleteTarget.item.label}”? This cannot be undone.`;
    }
    const extras: string[] = [];
    if (deleteTarget.group.linkedFees.length > 0) {
      extras.push(
        `${String(deleteTarget.group.linkedFees.length)} linked fee${deleteTarget.group.linkedFees.length === 1 ? '' : 's'}`,
      );
    }
    if (deleteTarget.group.allDeletedSplits.length > 0) {
      extras.push(`${String(deleteTarget.group.allDeletedSplits.length)} split lines`);
    }
    if (deleteTarget.group.linkedDebtEntry !== null) {
      extras.push('its linked debt entry');
    }
    const suffix = extras.length > 0 ? ` along with ${extras.join(', ')}` : '';
    return `Permanently delete “${formatGroupHeading(deleteTarget.group)}”${suffix}? This removes the record immediately and cannot be undone.`;
  }, [deleteTarget]);

  if (!isLoaded) {
    return (
      <div role="status" aria-live="polite" className="space-y-3">
        <span className="sr-only">Loading Recycle Bin…</span>
        <div className="h-20 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
        <div className="h-24 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">30-Day Recycle Bin</h2>
          <p className="mt-1 max-w-[65ch] text-xs leading-relaxed text-[var(--text-muted)]">
            Deleted transactions stay recoverable for {String(TRASH_RETENTION_DAYS)} days before
            automatic child-before-parent permanent cleanup. Restored items queue automatically for
            cloud sync.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRunCleanup}
          disabled={cleaning}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshIcon className={`h-3.5 w-3.5 ${cleaning ? 'animate-spin' : ''}`} />
          <span>{cleaning ? 'Cleaning…' : 'Run Cleanup Now'}</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2.5 text-xs text-[var(--text-secondary)]">
        <span>Last auto-cleanup: {formatShortDateTime(lastCleanupAt, 'Not run yet')}</span>
        <span className="tabular-nums">
          {String(listing.totalCount)} item{listing.totalCount === 1 ? '' : 's'} in Trash
          {pendingCloudCount > 0 ? ` · ${String(pendingCloudCount)} awaiting cloud removal` : ''}
        </span>
      </div>

      {feedback !== null ? (
        <p
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`rounded-lg border px-3.5 py-2.5 text-xs ${
            feedback.kind === 'error'
              ? 'border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]'
              : 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
          }`}
        >
          {feedback.message}
        </p>
      ) : null}

      {listing.transactions.length === 0 ? (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-5 py-8 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--surface-panel)] text-[var(--text-muted)]">
            <TrashIcon className="h-5 w-5" />
          </div>
          <p className="mt-3 text-sm font-semibold text-[var(--text-primary)]">
            No deleted transactions
          </p>
          <p className="mx-auto mt-1 max-w-[48ch] text-xs text-[var(--text-muted)]">
            Transactions you delete stay here for {String(TRASH_RETENTION_DAYS)} days so you can
            restore them anytime.
          </p>
        </div>
      ) : (
        <ul className="space-y-3" aria-label="Deleted transactions">
          {listing.transactions.map((group) => {
            const isBusy = busyId === group.primary.id;
            return (
              <li
                key={group.primary.id}
                className="fp-ledger-item rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {formatGroupHeading(group)}
                      </h3>
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${countdownToneClass(
                          group.daysRemaining,
                        )}`}
                      >
                        {formatCountdown(group.daysRemaining)}
                      </span>
                    </div>

                    <p className="text-xs text-[var(--text-muted)] tabular-nums">
                      {formatLocalDateDisplay(group.primary.date)}
                      {group.wallet ? ` · ${group.wallet.name}` : ''}
                      {group.primary.note ? ` · ${group.primary.note}` : ''}
                    </p>

                    {group.linkedFees.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs text-[var(--text-secondary)]">
                        <span>Includes linked fee:</span>
                        {group.linkedFees.map((fee) => (
                          <span
                            key={fee.id}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2 py-0.5"
                          >
                            <MoneyAmount paisa={fee.totalAmountPaisa} />
                          </span>
                        ))}
                      </div>
                    ) : null}

                    {group.splits.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs text-[var(--text-secondary)]">
                        <SplitIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                        <span>{String(group.splits.length)} split lines restore together</span>
                      </div>
                    ) : null}

                    {group.linkedDebtEntry !== null ? (
                      <p className="pt-1 text-xs text-[var(--text-secondary)]">
                        Linked debt entry{group.contact ? ` (${group.contact.name})` : ''} restores
                        together if balances remain valid.
                      </p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-2">
                    <MoneyAmount
                      paisa={group.primary.totalAmountPaisa}
                      className="text-sm font-semibold text-[var(--text-primary)] tabular-nums"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          handleRestoreGroup(group);
                        }}
                        disabled={busyId !== null}
                        aria-label={`Restore ${formatGroupHeading(group)}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <RotateCcwIcon className="h-3.5 w-3.5" />
                        <span>{isBusy ? 'Restoring…' : 'Restore'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTarget({ kind: 'tx', group });
                        }}
                        disabled={busyId !== null}
                        aria-label={`Delete permanently ${formatGroupHeading(group)}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-2.5 text-xs font-semibold text-[var(--status-rose-fg)] transition-colors hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:brightness-110"
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
                        <span>Delete Permanently</span>
                      </button>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {listing.otherItems.length > 0 ? (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
          <button
            type="button"
            onClick={() => {
              setOtherExpanded((prev) => !prev);
            }}
            aria-expanded={otherExpanded}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
          >
            <span>Other Deleted Items ({String(listing.otherItems.length)})</span>
            <ChevronDownIcon
              className={`h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform ${
                otherExpanded ? 'rotate-180' : ''
              }`}
            />
          </button>
          {otherExpanded ? (
            <ul className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
              {listing.otherItems.map((item) => {
                const key = `${item.table}:${item.id}`;
                return (
                  <li
                    key={key}
                    className="fp-ledger-item flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                          {item.label}
                        </span>
                        <span className="rounded-md bg-[var(--surface-panel)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                          {item.entityLabel}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${countdownToneClass(
                            item.daysRemaining,
                          )}`}
                        >
                          {formatCountdown(item.daysRemaining)}
                        </span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          handleRestoreOther(item);
                        }}
                        disabled={busyId !== null}
                        aria-label={`Restore ${item.entityLabel} ${item.label}`}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                      >
                        <RotateCcwIcon className="h-3.5 w-3.5" />
                        <span>Restore</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTarget({ kind: 'other', item });
                        }}
                        disabled={busyId !== null}
                        aria-label={`Delete permanently ${item.entityLabel} ${item.label}`}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-2.5 text-xs font-semibold text-[var(--status-rose-fg)] hover:brightness-95 disabled:opacity-50 dark:hover:brightness-110"
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete Permanently?"
        description={deleteConfirmMessage}
        confirmLabel="Delete Permanently"
        tone="danger"
        onCancel={() => {
          setDeleteTarget(null);
        }}
        onConfirm={handleConfirmPermanentDelete}
      />
    </div>
  );
}

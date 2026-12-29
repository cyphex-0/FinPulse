import { useEffect, useId, useRef, useState } from 'react';
import { useShortcut } from '../shortcuts/shortcuts-context';
import { useSync } from '../sync/sync-context';
import { RefreshIcon, XIcon } from './Icons';
import { SyncBadge, type SyncBadgeState } from './SyncBadge';

export interface SyncStatusControlProps {
  onRequestReAuth: () => void;
}

function formatExactLastSynced(iso: string | null): string {
  if (iso === null) {
    return 'Not synced yet';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Recently synced';
  }
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getHeading(status: SyncBadgeState, authPaused: boolean): string {
  if (authPaused) {
    return 'Sign-in required to sync';
  }
  switch (status) {
    case 'synced':
      return 'Cloud Sync Active';
    case 'syncing':
      return 'Synchronizing';
    case 'offline':
      return 'Working Offline';
    case 'error':
      return 'Sync Attention Needed';
  }
}

export function SyncStatusControl({ onRequestReAuth }: SyncStatusControlProps) {
  const {
    snapshot,
    actions: { syncNow },
  } = useSync();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();

  useShortcut('Escape', () => {
    if (open) {
      setOpen(false);
    }
  });

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (
        containerRef.current !== null &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <SyncBadge
        status={snapshot.status}
        pendingCount={snapshot.pendingCount}
        {...(snapshot.labelOverride !== undefined ? { labelOverride: snapshot.labelOverride } : {})}
        detailText={snapshot.detailText}
        ariaHasPopup="dialog"
        ariaExpanded={open}
        onAction={() => {
          setOpen((prev) => !prev);
        }}
      />

      {open ? (
        <div
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          className="fp-popover-shadow absolute top-full right-0 z-50 mt-2 w-[min(18rem,calc(100vw-1.5rem))] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 sm:w-80"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 id={titleId} className="text-sm font-semibold text-[var(--text-primary)]">
                {getHeading(snapshot.status, snapshot.authPaused)}
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">{snapshot.detailText}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
              }}
              aria-label="Close sync details"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <XIcon className="h-3.5 w-3.5" />
            </button>
          </div>

          <dl className="mt-3 space-y-1.5 border-t border-[var(--border-subtle)] pt-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Pending changes</dt>
              <dd className="font-medium text-[var(--text-primary)] tabular-nums">
                {snapshot.pendingCount}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Last synced</dt>
              <dd className="font-medium text-[var(--text-primary)] tabular-nums">
                {formatExactLastSynced(snapshot.lastSyncedAt)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Cloud cursor</dt>
              <dd className="font-medium text-[var(--text-primary)] tabular-nums">
                #{snapshot.lastSyncedSeq}
              </dd>
            </div>
            {snapshot.rejectedCount > 0 ? (
              <div className="flex items-center justify-between gap-2 text-[var(--status-rose-fg)]">
                <dt>Needs attention</dt>
                <dd className="font-semibold tabular-nums">
                  {snapshot.rejectedCount} item{snapshot.rejectedCount === 1 ? '' : 's'}
                </dd>
              </div>
            ) : null}
          </dl>

          {snapshot.bootstrap.isBootstrapping ? (
            <div
              role="status"
              aria-live="polite"
              className="mt-3 rounded-lg border border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] px-3 py-2 text-xs text-[var(--status-slate-fg)]"
            >
              Restoring history from cloud… {snapshot.bootstrap.fetchedCount} records loaded
              {snapshot.bootstrap.currentTable !== null
                ? ` (${snapshot.bootstrap.currentTable})`
                : ''}
            </div>
          ) : null}

          {snapshot.errorMessage !== null && !snapshot.authPaused ? (
            <p
              role="alert"
              className="mt-3 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
            >
              {snapshot.errorMessage}
            </p>
          ) : null}

          <div className="mt-3.5 flex items-center gap-2">
            {snapshot.authPaused ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onRequestReAuth();
                }}
                className="flex h-9 w-full items-center justify-center rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
              >
                Sign In Again
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  void syncNow();
                }}
                disabled={!snapshot.isOnline || snapshot.isSyncing}
                className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshIcon
                  className={`h-3.5 w-3.5 shrink-0 ${snapshot.isSyncing ? 'animate-spin' : ''}`}
                />
                <span>
                  {!snapshot.isOnline
                    ? 'Sync Now (Offline)'
                    : snapshot.isSyncing
                      ? 'Syncing…'
                      : snapshot.status === 'error'
                        ? 'Retry Sync'
                        : 'Sync Now'}
                </span>
              </button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

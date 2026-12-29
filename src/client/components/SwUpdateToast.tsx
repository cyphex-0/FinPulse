import { useSyncExternalStore } from 'react';
import { swUpdateStore, type SwUpdateStore } from '../pwa/sw-update-store';
import { RefreshIcon } from './Icons';

export interface SwUpdateToastProps {
  store?: SwUpdateStore;
}

/**
 * Non-disruptive Service Worker update notification toast.
 * Displays strictly when a new SW is waiting (`needRefresh === true`) so active
 * offline work and form entry are never interrupted unexpectedly.
 */
export function SwUpdateToast({ store = swUpdateStore }: SwUpdateToastProps) {
  const { needRefresh, isUpdating } = useSyncExternalStore(
    store.subscribe,
    store.getState,
    store.getState,
  );

  if (!needRefresh) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fp-popover-shadow fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-4 z-40 flex items-center justify-between gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 py-3 sm:left-auto sm:max-w-sm md:right-6 md:bottom-6"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--status-slate-bg)] text-[var(--status-slate-fg)]">
          <RefreshIcon className={isUpdating ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[var(--text-primary)]">Update available</p>
          <p className="text-xs text-[var(--text-secondary)]">
            {isUpdating ? 'Reloading app…' : 'Reload when you are ready.'}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => {
            store.dismissRefresh();
          }}
          disabled={isUpdating}
          className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
        >
          Later
        </button>
        <button
          type="button"
          onClick={() => {
            void store.applyUpdate();
          }}
          disabled={isUpdating}
          className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
        >
          {isUpdating ? 'Updating…' : 'Reload'}
        </button>
      </div>
    </div>
  );
}

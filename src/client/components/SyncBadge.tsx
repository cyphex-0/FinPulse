import { AlertCircleIcon, CheckCircleIcon, CloudOffIcon, RefreshIcon } from './Icons';

export type SyncBadgeState = 'synced' | 'syncing' | 'offline' | 'error';

export interface SyncBadgeProps {
  status: SyncBadgeState;
  pendingCount?: number;
  labelOverride?: string;
  detailText?: string;
  onAction?: () => void;
  className?: string;
}

const STATE_STYLES: Readonly<Record<SyncBadgeState, string>> = {
  synced:
    'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]',
  syncing:
    'border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] text-[var(--status-slate-fg)]',
  offline:
    'border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] text-[var(--status-amber-fg)]',
  error:
    'border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]',
};

function getDefaultLabel(status: SyncBadgeState, pendingCount: number): string {
  switch (status) {
    case 'synced':
      return 'Synced';
    case 'syncing':
      return 'Syncing…';
    case 'offline':
      return pendingCount > 0 ? `Offline • ${String(pendingCount)} pending` : 'Offline';
    case 'error':
      return 'Sync Error — Retry';
  }
}

function getMobileLabel(status: SyncBadgeState, pendingCount: number): string {
  switch (status) {
    case 'synced':
      return 'Online';
    case 'syncing':
      return 'Sync…';
    case 'offline':
      return pendingCount > 0 ? `${String(pendingCount)} pending` : 'Offline';
    case 'error':
      return 'Retry';
  }
}

function StatusGlyph({ status }: { status: SyncBadgeState }) {
  switch (status) {
    case 'synced':
      return <CheckCircleIcon className="h-3.5 w-3.5 shrink-0" />;
    case 'syncing':
      return <RefreshIcon className="h-3.5 w-3.5 shrink-0 animate-spin" />;
    case 'offline':
      return <CloudOffIcon className="h-3.5 w-3.5 shrink-0" />;
    case 'error':
      return <AlertCircleIcon className="h-3.5 w-3.5 shrink-0" />;
  }
}

/**
 * Extensible 4-state Sync Status Badge slot (PRD §2.3).
 * Wired to a non-syncing shell status in Phase 2 until Phase 4 attaches live sync state.
 */
export function SyncBadge({
  status,
  pendingCount = 0,
  labelOverride,
  detailText,
  onAction,
  className = '',
}: SyncBadgeProps) {
  const fullLabel = labelOverride ?? getDefaultLabel(status, pendingCount);
  const compactLabel = labelOverride ?? getMobileLabel(status, pendingCount);
  const title = detailText ?? fullLabel;
  const baseClasses =
    `inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap tabular-nums transition-colors ${STATE_STYLES[status]} ${className}`.trim();

  if (onAction !== undefined) {
    return (
      <button
        type="button"
        onClick={onAction}
        title={title}
        aria-label={title}
        className={`${baseClasses} cursor-pointer hover:brightness-95 dark:hover:brightness-110`}
      >
        <StatusGlyph status={status} />
        <span className="hidden sm:inline">{fullLabel}</span>
        <span className="sm:hidden">{compactLabel}</span>
      </button>
    );
  }

  return (
    <span role="status" aria-live="polite" title={title} className={baseClasses}>
      <StatusGlyph status={status} />
      <span className="hidden sm:inline">{fullLabel}</span>
      <span className="sm:hidden">{compactLabel}</span>
    </span>
  );
}

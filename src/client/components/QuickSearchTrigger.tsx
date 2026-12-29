import { SearchIcon, XIcon } from './Icons';

export interface QuickSearchTriggerProps {
  onOpen: () => void;
  expanded?: boolean;
}

export function QuickSearchTrigger({ onOpen, expanded = false }: QuickSearchTriggerProps) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Open quick search"
      aria-haspopup="dialog"
      aria-expanded={expanded}
      title="Quick search (/)"
      className="inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 text-sm text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] lg:px-3"
    >
      <SearchIcon className="h-4 w-4 shrink-0" />
      <span className="hidden lg:inline">Search</span>
      <kbd className="hidden rounded border border-[var(--border-strong)] bg-[var(--surface-panel)] px-1.5 py-0.5 font-sans text-[11px] font-medium text-[var(--text-muted)] lg:inline">
        /
      </kbd>
    </button>
  );
}

export function QuickSearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) {
    return null;
  }

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 px-4 pt-20 sm:pt-24"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-search-title"
        onClick={(event) => {
          event.stopPropagation();
        }}
        className="fp-overlay-scroll fp-popover-shadow max-h-[85vh] w-full max-w-md overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-panel)] text-[var(--text-secondary)]">
              <SearchIcon className="h-4 w-4" />
            </span>
            <h2
              id="quick-search-title"
              className="text-base font-semibold text-[var(--text-primary)]"
            >
              Quick Search
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick search"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">
          Global offline search across notes, categories, wallets, tags, and amounts plugs into this
          trigger in Phase 6. The{' '}
          <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-panel)] px-1.5 py-0.5 font-sans text-xs font-medium text-[var(--text-primary)]">
            /
          </kbd>{' '}
          and{' '}
          <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-panel)] px-1.5 py-0.5 font-sans text-xs font-medium text-[var(--text-primary)]">
            Esc
          </kbd>{' '}
          keyboard bindings are active now.
        </p>
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 py-1.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

import { useMemo, useState } from 'react';
import type { Category, QuickTemplate, Wallet } from '../../../shared/schema';
import { BookmarkIcon, PlusIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { fireQuickTemplate } from './template-service';
import { TemplatesManagerDrawer } from './TemplatesManagerDrawer';
import { softDeleteTransactionWithLinks } from './transaction-service';
import { useUndoToast } from './undo-toast-context';

export interface QuickTemplatesStripProps {
  templates: readonly QuickTemplate[];
  wallets: readonly Wallet[];
  categories: readonly Category[];
  tagSuggestions?: readonly string[];
}

/**
 * Reusable 1-Tap Quick Templates strip with built-in Manager drawer and 5s Undo Toast.
 * Exported directly for Phase 9's Home Dashboard bento with zero duplication.
 */
export function QuickTemplatesStrip({
  templates,
  wallets,
  categories,
  tagSuggestions = [],
}: QuickTemplatesStripProps) {
  const { todayLocalDate } = usePreferences();
  const { showUndoToast } = useUndoToast();
  const [managerOpen, setManagerOpen] = useState(false);
  const [firingId, setFiringId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const walletById = useMemo(() => new Map(wallets.map((w) => [w.id, w])), [wallets]);

  const handleFire = (tpl: QuickTemplate) => {
    if (firingId !== null) {
      return;
    }
    setFiringId(tpl.id);
    setError(null);
    void fireQuickTemplate(getDefaultSyncOutbox(), getAppDb(), tpl.id, { date: todayLocalDate })
      .then(({ transaction }) => {
        showUndoToast({
          message: `Logged “${tpl.title}”`,
          onUndo: async () => {
            await softDeleteTransactionWithLinks(
              getDefaultSyncOutbox(),
              getAppDb(),
              transaction.id,
            );
          },
        });
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to log template.');
      })
      .finally(() => {
        setFiringId(null);
      });
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
          <BookmarkIcon className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span>1-Tap Quick Templates</span>
        </div>
        <button
          type="button"
          onClick={() => {
            setManagerOpen(true);
          }}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
        >
          <PlusIcon className="h-3.5 w-3.5" />
          <span>{templates.length === 0 ? 'Add Template' : 'Manage'}</span>
        </button>
      </div>

      {error !== null ? (
        <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
          {error}
        </p>
      ) : null}

      {templates.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 py-3 text-xs text-[var(--text-muted)]">
          Save frequent entries (e.g. Varsity Rickshaw · ৳30) to log them in one tap.
        </p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {templates.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              disabled={firingId === tpl.id}
              onClick={() => {
                handleFire(tpl);
              }}
              className="inline-flex min-h-[44px] max-w-full items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3.5 py-2 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50 disabled:opacity-50"
            >
              <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                {tpl.title}
              </span>
              <MoneyAmount
                paisa={tpl.amountPaisa}
                className={`shrink-0 text-xs font-semibold ${
                  tpl.kind === 'income'
                    ? 'text-[var(--status-emerald-fg)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              />
              <span className="hidden truncate text-[11px] text-[var(--text-muted)] sm:inline">
                {walletById.get(tpl.walletId)?.name ?? ''}
              </span>
            </button>
          ))}
        </div>
      )}

      <TemplatesManagerDrawer
        open={managerOpen}
        templates={templates}
        wallets={wallets}
        categories={categories}
        tagSuggestions={tagSuggestions}
        onClose={() => {
          setManagerOpen(false);
        }}
      />
    </div>
  );
}

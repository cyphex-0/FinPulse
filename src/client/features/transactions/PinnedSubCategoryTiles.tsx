import { useMemo, useState } from 'react';
import { utcToLocalTimeHHMM } from '../../../shared/calendar';
import type { Category, Transaction, TransactionSplit, Wallet } from '../../../shared/schema';
import { EntityBadge } from '../../components/EntityIcons';
import { ChevronDownIcon, PencilIcon, PlusIcon, TrashIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useQuickAdd } from './quick-add-context';
import {
  getTodayEntriesForSubCategory,
  restoreDeletedTransaction,
  softDeleteTransactionWithLinks,
} from './transaction-service';
import { useUndoToast } from './undo-toast-context';

export interface PinnedSubCategoryTilesProps {
  categories: readonly Category[];
  wallets: readonly Wallet[];
  transactions: readonly Transaction[];
  splits: readonly TransactionSplit[];
  columns?: 'default' | 'two_column';
  onManageCategories?: () => void;
}

/**
 * Reusable Pinned Daily Sub-Category Tile grid with expandable Today's Mini-Log
 * (1-tap `+`, 1-tap Edit, 1-tap Delete with 5-second Undo Toast).
 * Exported directly for Phase 9's Home Dashboard bento with zero duplication.
 */
export function PinnedSubCategoryTiles({
  categories,
  wallets,
  transactions,
  splits,
  columns = 'default',
  onManageCategories,
}: PinnedSubCategoryTilesProps) {
  const { todayLocalDate, timeZone } = usePreferences();
  const {
    actions: { openNewExpense, openEditTransaction },
  } = useQuickAdd();
  const { showUndoToast } = useUndoToast();
  const [expandedSubId, setExpandedSubId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const walletById = useMemo(() => new Map(wallets.map((w) => [w.id, w])), [wallets]);

  const pinnedSubs = useMemo(
    () =>
      categories
        .filter(
          (c) =>
            c.deletedAt === null &&
            !c.isArchived &&
            c.parentId !== null &&
            c.role === 'expense' &&
            c.pinToHome,
        )
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [categories],
  );

  const summaryBySubId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof getTodayEntriesForSubCategory>>();
    for (const sub of pinnedSubs) {
      map.set(sub.id, getTodayEntriesForSubCategory(transactions, splits, sub.id, todayLocalDate));
    }
    return map;
  }, [pinnedSubs, transactions, splits, todayLocalDate]);

  const handleDeleteEntry = (transactionId: string) => {
    setActionError(null);
    void softDeleteTransactionWithLinks(getDefaultSyncOutbox(), getAppDb(), transactionId)
      .then((payload) => {
        if (payload !== null) {
          showUndoToast({
            message: payload.label,
            onUndo: async () => {
              await restoreDeletedTransaction(getDefaultSyncOutbox(), getAppDb(), payload);
            },
          });
        }
      })
      .catch((err: unknown) => {
        setActionError(err instanceof Error ? err.message : 'Unable to delete entry.');
      });
  };

  if (pinnedSubs.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 py-4 text-xs text-[var(--text-muted)]">
        <p>
          Pin frequent daily sub-categories (like Food or Transport) in Categories for 1-tap logging
          and Today&apos;s Mini-Log.
        </p>
        {onManageCategories !== undefined ? (
          <button
            type="button"
            onClick={onManageCategories}
            className="mt-2 font-semibold text-[var(--accent)] hover:underline"
          >
            Open Categories
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {actionError !== null ? (
        <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
          {actionError}
        </p>
      ) : null}

      <div
        className={
          columns === 'two_column'
            ? 'grid grid-cols-1 gap-3 sm:grid-cols-2'
            : 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3'
        }
      >
        {pinnedSubs.map((sub) => {
          const summary = summaryBySubId.get(sub.id);
          const totalPaisa = summary?.totalPaisa ?? 0;
          const entries = summary?.entries ?? [];
          const isExpanded = expandedSubId === sub.id;

          return (
            <div
              key={sub.id}
              className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]"
            >
              <div className="flex items-center gap-3 p-3.5">
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => {
                    setExpandedSubId((prev) => (prev === sub.id ? null : sub.id));
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left transition-colors hover:opacity-90"
                >
                  <EntityBadge icon={sub.icon} color={sub.color} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                      {sub.name}
                    </p>
                    <p className="mt-0.5 flex items-center gap-1 text-xs text-[var(--text-muted)]">
                      <span>Today:</span>
                      <MoneyAmount
                        paisa={totalPaisa}
                        className="font-semibold text-[var(--text-primary)]"
                      />
                      {entries.length > 0 ? (
                        <span className="tabular-nums">({entries.length})</span>
                      ) : null}
                      <ChevronDownIcon
                        className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                          isExpanded ? 'rotate-180' : ''
                        }`}
                      />
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    openNewExpense({ subCategoryId: sub.id, date: todayLocalDate });
                  }}
                  aria-label={`Quick add ${sub.name} expense`}
                  title={`Log ${sub.name} expense`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
                >
                  <PlusIcon className="h-5 w-5" />
                </button>
              </div>

              {isExpanded ? (
                <div className="border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3.5 py-2.5">
                  {entries.length === 0 ? (
                    <p className="py-1 text-xs text-[var(--text-muted)]">
                      No {sub.name} entries logged today.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--border-subtle)]">
                      {entries.map((entry) => {
                        const walletName = walletById.get(entry.walletId)?.name ?? 'Wallet';
                        return (
                          <li
                            key={entry.key}
                            className="flex items-center justify-between gap-2 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                                {entry.note ?? walletName}
                                {entry.isSplitLine ? (
                                  <span className="ml-1.5 rounded bg-[var(--accent-soft)] px-1 py-0.5 text-[10px] font-semibold text-[var(--accent-soft-fg)]">
                                    Split
                                  </span>
                                ) : null}
                              </p>
                              <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                                {utcToLocalTimeHHMM(entry.occurredAt, timeZone)} · {walletName}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <MoneyAmount
                                paisa={entry.amountPaisa}
                                className="mr-1 text-xs font-semibold text-[var(--text-primary)]"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  openEditTransaction(entry.transactionId);
                                }}
                                aria-label={`Edit ${sub.name} entry`}
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                              >
                                <PencilIcon className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  handleDeleteEntry(entry.transactionId);
                                }}
                                aria-label={
                                  entry.isSplitLine
                                    ? `Delete entire split receipt containing ${sub.name}`
                                    : `Delete ${sub.name} entry`
                                }
                                title={
                                  entry.isSplitLine
                                    ? 'Deletes the parent split receipt (Undo available)'
                                    : 'Delete entry'
                                }
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--status-rose-bg)] hover:text-[var(--status-rose-fg)]"
                              >
                                <TrashIcon className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

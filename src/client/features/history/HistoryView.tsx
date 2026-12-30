import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { addDaysToLocalDate, type LocalDate } from '../../../shared/calendar';
import { tryParseTakaToPaisa } from '../../../shared/money';
import type { TransactionKind } from '../../../shared/schema';
import { formatPaisaForInput } from '../../components/amount-utils';
import {
  CalendarIcon,
  DownloadIcon,
  FilterIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { useAccountingSnapshot } from '../../hooks/useFinPulseData';
import { useMonth } from '../../month/month-context';
import { usePreferences } from '../../preferences/preferences-context';
import { usePrivacyMask } from '../../privacy/privacy-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useQuickAdd } from '../transactions/quick-add-context';
import {
  restoreDeletedTransaction,
  softDeleteTransactionWithLinks,
} from '../transactions/transaction-service';
import { TransactionRow } from '../transactions/TransactionRow';
import { useUndoToast } from '../transactions/undo-toast-context';
import { downloadCsvFile } from './csv-download';
import { buildTransactionsCsv } from './csv-export';
import {
  buildHistorySearchIndex,
  countActiveHistoryFilters,
  createDefaultHistoryFilters,
  filterAndGroupTransactions,
  parseHistoryFiltersFromSearch,
  serializeHistoryFiltersToSearch,
  type HistoryDateRangePreset,
  type HistoryFilters,
  type NecessityFilter,
  type WalletBudgetScope,
} from './history-filter';

const DATE_RANGE_OPTIONS: readonly { id: HistoryDateRangePreset; label: string }[] = [
  { id: 'month', label: 'Month' },
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'Week' },
  { id: 'last_month', label: 'Last Month' },
  { id: 'all', label: 'All' },
  { id: 'custom', label: 'Custom' },
];

const KIND_OPTIONS: readonly { id: TransactionKind; label: string }[] = [
  { id: 'expense', label: 'Expense' },
  { id: 'income', label: 'Income' },
  { id: 'transfer', label: 'Transfer' },
  { id: 'balance_adjustment', label: 'Adjustment' },
  { id: 'debt_movement', label: 'Debt' },
];

const DATE_HEADER_FORMATTER = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

function formatDateHeaderLabel(date: LocalDate, todayLocalDate: LocalDate): string {
  const parts = date.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const formatted = DATE_HEADER_FORMATTER.format(new Date(Date.UTC(year, month - 1, day)));
  if (date === todayLocalDate) {
    return `Today · ${formatted}`;
  }
  if (date === addDaysToLocalDate(todayLocalDate, -1)) {
    return `Yesterday · ${formatted}`;
  }
  return formatted;
}

export function HistoryView({ searchFocusSignal = 0 }: { searchFocusSignal?: number }) {
  const {
    state: { monthKey, monthLabel },
  } = useMonth();
  const { todayLocalDate, timeZone, formatOptions } = usePreferences();
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { data: snapshot, isLoaded } = useAccountingSnapshot();
  const {
    actions: { openNewExpense, openEditTransaction },
  } = useQuickAdd();
  const { showUndoToast } = useUndoToast();

  const [filters, setFilters] = useState<HistoryFilters>(() =>
    parseHistoryFiltersFromSearch(window.location.search),
  );
  const [minText, setMinText] = useState(() =>
    filters.minAmountPaisa !== null ? formatPaisaForInput(filters.minAmountPaisa) : '',
  );
  const [maxText, setMaxText] = useState(() =>
    filters.maxAmountPaisa !== null ? formatPaisaForInput(filters.maxAmountPaisa) : '',
  );
  const [minError, setMinError] = useState<string | null>(null);
  const [maxError, setMaxError] = useState<string | null>(null);
  const [filtersExpanded, setFiltersExpanded] = useState(
    () => countActiveHistoryFilters(parseHistoryFiltersFromSearch(window.location.search)) > 0,
  );
  const [actionError, setActionError] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const deferredQuery = useDeferredValue(filters.query);

  // Focus search cleanly when user presses `/` or clicks top-bar Search trigger.
  useEffect(() => {
    if (searchFocusSignal > 0) {
      searchInputRef.current?.focus({ preventScroll: false });
      searchInputRef.current?.select();
    }
  }, [searchFocusSignal]);

  // Sync active filters into URL query string without clobbering `?month=YYYY-MM`.
  useEffect(() => {
    const nextSearch = serializeHistoryFiltersToSearch(filters, window.location.search);
    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  }, [filters]);

  const index = useMemo(() => buildHistorySearchIndex(snapshot), [snapshot]);
  const categoryNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const [id, cat] of index.categoryById) {
      map.set(id, cat.name);
    }
    return map;
  }, [index.categoryById]);

  const deferredFilters = useMemo<HistoryFilters>(
    () => ({ ...filters, query: deferredQuery }),
    [filters, deferredQuery],
  );

  const { groups, summary } = useMemo(
    () =>
      filterAndGroupTransactions(
        index,
        deferredFilters,
        monthKey,
        todayLocalDate,
        formatOptions.symbol ?? '৳',
      ),
    [index, deferredFilters, monthKey, todayLocalDate, formatOptions.symbol],
  );

  const activeFilterCount = countActiveHistoryFilters(filters);
  const isSearchStale = filters.query !== deferredQuery;

  const liveWallets = useMemo(
    () =>
      [...index.walletById.values()].sort(
        (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
      ),
    [index.walletById],
  );

  const categoryTree = useMemo(() => {
    const all = [...index.categoryById.values()].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
    );
    const parents = all.filter((c) => c.parentId === null);
    return parents.map((parent) => ({
      parent,
      children: all.filter((c) => c.parentId === parent.id),
    }));
  }, [index.categoryById]);

  const toggleKind = (kind: TransactionKind) => {
    setFilters((prev) => {
      const exists = prev.kinds.includes(kind);
      return {
        ...prev,
        kinds: exists ? prev.kinds.filter((k) => k !== kind) : [...prev.kinds, kind],
      };
    });
  };

  const toggleTag = (tag: string) => {
    setFilters((prev) => {
      const exists = prev.tags.includes(tag);
      return {
        ...prev,
        tags: exists ? prev.tags.filter((t) => t !== tag) : [...prev.tags, tag],
      };
    });
  };

  const handleMinChange = (value: string) => {
    setMinText(value);
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      setMinError(null);
      setFilters((prev) => ({ ...prev, minAmountPaisa: null }));
      return;
    }
    const parsed = tryParseTakaToPaisa(trimmed);
    if (parsed.ok && parsed.paisa >= 0) {
      setMinError(null);
      setFilters((prev) => ({ ...prev, minAmountPaisa: parsed.paisa }));
    } else {
      setMinError('Enter a non-negative number.');
    }
  };

  const handleMaxChange = (value: string) => {
    setMaxText(value);
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      setMaxError(null);
      setFilters((prev) => ({ ...prev, maxAmountPaisa: null }));
      return;
    }
    const parsed = tryParseTakaToPaisa(trimmed);
    if (parsed.ok && parsed.paisa >= 0) {
      setMaxError(null);
      setFilters((prev) => ({ ...prev, maxAmountPaisa: parsed.paisa }));
    } else {
      setMaxError('Enter a non-negative number.');
    }
  };

  const resetAllFilters = () => {
    setFilters(createDefaultHistoryFilters());
    setMinText('');
    setMaxText('');
    setMinError(null);
    setMaxError(null);
  };

  const handleDelete = (transactionId: string) => {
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
        setActionError(err instanceof Error ? err.message : 'Unable to delete transaction.');
      });
  };

  const handleExportCsv = () => {
    if (summary.receiptCount === 0) {
      return;
    }
    // Intentionally exports real unmasked numeric amounts even when Privacy Mask is ON.
    const csv = buildTransactionsCsv(groups, index, { timeZone });
    const suffix =
      filters.dateRange === 'month'
        ? monthKey
        : filters.dateRange === 'custom' && filters.customStart !== null
          ? `${filters.customStart}_${filters.customEnd ?? 'end'}`
          : filters.dateRange;
    downloadCsvFile(csv, `finpulse-history-${suffix}.csv`);
  };

  const hasAnyTransactions = index.items.length > 0;

  return (
    <section className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            History
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {filters.dateRange === 'month'
              ? `Date-grouped ledger for ${monthLabel} · instant offline search.`
              : 'Date-grouped offline ledger across filtered transactions.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={summary.receiptCount === 0}
            onClick={handleExportCsv}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <DownloadIcon className="h-4 w-4" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => {
              openNewExpense();
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <PlusIcon className="h-4 w-4" />
            <span>New Expense</span>
          </button>
        </div>
      </div>

      {/* Search + Quick Date Range + Filter Toggle */}
      <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <label htmlFor="history-search" className="sr-only">
              Search transactions
            </label>
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              ref={searchInputRef}
              id="history-search"
              name="historySearch"
              type="search"
              autoComplete="off"
              spellCheck={false}
              value={filters.query}
              onChange={(event) => {
                setFilters((prev) => ({ ...prev, query: event.target.value }));
              }}
              placeholder="Search notes, categories, মানিব্যাগ, #tags, amounts…"
              className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-canvas)] pr-9 pl-9 text-sm text-[var(--text-primary)] transition-colors placeholder:text-[var(--text-muted)]/75 hover:border-[var(--text-muted)]"
            />
            {filters.query.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setFilters((prev) => ({ ...prev, query: '' }));
                }}
                aria-label="Clear search"
                className="absolute top-1/2 right-2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              >
                <XIcon className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <button
            type="button"
            aria-expanded={filtersExpanded}
            onClick={() => {
              setFiltersExpanded((prev) => !prev);
            }}
            className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors ${
              activeFilterCount > 0 || filtersExpanded
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                : 'border-[var(--border-strong)] bg-[var(--surface-panel)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <FilterIcon className="h-3.5 w-3.5" />
            <span>Filters</span>
            {activeFilterCount > 0 ? (
              <span className="rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-fg)] tabular-nums">
                {activeFilterCount}
              </span>
            ) : null}
          </button>

          {activeFilterCount > 0 || filters.query.length > 0 ? (
            <button
              type="button"
              onClick={resetAllFilters}
              className="h-10 rounded-lg px-2.5 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              Reset
            </button>
          ) : null}
        </div>

        {/* 1-Tap Date Range Pills */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Date range">
          <CalendarIcon className="mr-1 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          {DATE_RANGE_OPTIONS.map((option) => {
            const active = filters.dateRange === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setFilters((prev) => ({ ...prev, dateRange: option.id }));
                }}
                className={`h-8 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {option.id === 'month' ? monthLabel : option.label}
              </button>
            );
          })}
        </div>

        {filters.dateRange === 'custom' ? (
          <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="history-date-from"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                From Date
              </label>
              <input
                id="history-date-from"
                name="customStart"
                type="date"
                value={filters.customStart ?? ''}
                onChange={(event) => {
                  setFilters((prev) => ({
                    ...prev,
                    customStart: event.target.value || null,
                  }));
                }}
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-canvas)] px-2.5 text-xs text-[var(--text-primary)] tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="history-date-to"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                To Date
              </label>
              <input
                id="history-date-to"
                name="customEnd"
                type="date"
                value={filters.customEnd ?? ''}
                onChange={(event) => {
                  setFilters((prev) => ({
                    ...prev,
                    customEnd: event.target.value || null,
                  }));
                }}
                className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-canvas)] px-2.5 text-xs text-[var(--text-primary)] tabular-nums"
              />
            </div>
          </div>
        ) : null}

        {/* Expandable Combinable Multi-Facet Filter Controls */}
        {filtersExpanded ? (
          <div className="space-y-3.5 border-t border-[var(--border-subtle)] pt-3.5">
            {/* Transaction Kinds */}
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-[var(--text-secondary)]">
                Transaction Type
              </span>
              <div className="flex flex-wrap gap-1.5">
                {KIND_OPTIONS.map((opt) => {
                  const active = filters.kinds.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        toggleKind(opt.id);
                      }}
                      className={`h-8 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                          : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {/* Parent / Sub-Category */}
              <div className="space-y-1">
                <label
                  htmlFor="history-filter-category"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Category
                </label>
                <select
                  id="history-filter-category"
                  name="categoryId"
                  value={filters.categoryId ?? ''}
                  onChange={(event) => {
                    setFilters((prev) => ({
                      ...prev,
                      categoryId: event.target.value || null,
                    }));
                  }}
                  className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-canvas)] px-2.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="">All Categories</option>
                  {categoryTree.map(({ parent, children }) => (
                    <optgroup key={parent.id} label={parent.name}>
                      <option value={parent.id}>All {parent.name}</option>
                      {children.map((sub) => (
                        <option key={sub.id} value={sub.id}>
                          {sub.name}
                          {sub.isArchived ? ' (Archived)' : ''}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>

              {/* Wallet Budget Scope */}
              <div className="space-y-1">
                <label
                  htmlFor="history-filter-budget"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Budget Scope
                </label>
                <select
                  id="history-filter-budget"
                  name="walletBudgetScope"
                  value={filters.walletBudgetScope}
                  onChange={(event) => {
                    setFilters((prev) => ({
                      ...prev,
                      walletBudgetScope: event.target.value as WalletBudgetScope,
                    }));
                  }}
                  className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-canvas)] px-2.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="all">All Wallets</option>
                  <option value="on_budget">On-Budget Only</option>
                  <option value="off_budget">Off-Budget Only</option>
                </select>
              </div>

              {/* Specific Wallet */}
              <div className="space-y-1">
                <label
                  htmlFor="history-filter-wallet"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Wallet
                </label>
                <select
                  id="history-filter-wallet"
                  name="walletId"
                  value={filters.walletId ?? ''}
                  onChange={(event) => {
                    setFilters((prev) => ({
                      ...prev,
                      walletId: event.target.value || null,
                    }));
                  }}
                  className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-canvas)] px-2.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="">Any Wallet</option>
                  {liveWallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                      {w.isArchived ? ' (Archived)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Necessity */}
              <div className="space-y-1">
                <label
                  htmlFor="history-filter-necessity"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Essential / Want
                </label>
                <select
                  id="history-filter-necessity"
                  name="necessity"
                  value={filters.necessity}
                  onChange={(event) => {
                    setFilters((prev) => ({
                      ...prev,
                      necessity: event.target.value as NecessityFilter,
                    }));
                  }}
                  className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-canvas)] px-2.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="all">All</option>
                  <option value="essential">Essential Only</option>
                  <option value="want">Want Only</option>
                </select>
              </div>
            </div>

            {/* Min - Max Amount */}
            <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
              <div className="space-y-1">
                <label
                  htmlFor="history-filter-min"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Min Amount ({formatOptions.symbol ?? '৳'})
                </label>
                <input
                  id="history-filter-min"
                  name="minAmount"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={minText}
                  aria-invalid={minError !== null ? true : undefined}
                  aria-describedby={minError !== null ? 'history-filter-min-err' : undefined}
                  onChange={(event) => {
                    handleMinChange(event.target.value);
                  }}
                  placeholder="0…"
                  className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-canvas)] px-2.5 text-xs text-[var(--text-primary)] tabular-nums transition-colors hover:border-[var(--accent)]"
                />
                {minError !== null ? (
                  <p
                    id="history-filter-min-err"
                    role="alert"
                    className="text-[11px] text-[var(--status-rose-fg)]"
                  >
                    {minError}
                  </p>
                ) : null}
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="history-filter-max"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Max Amount ({formatOptions.symbol ?? '৳'})
                </label>
                <input
                  id="history-filter-max"
                  name="maxAmount"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={maxText}
                  aria-invalid={maxError !== null ? true : undefined}
                  aria-describedby={maxError !== null ? 'history-filter-max-err' : undefined}
                  onChange={(event) => {
                    handleMaxChange(event.target.value);
                  }}
                  placeholder="Any…"
                  className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-canvas)] px-2.5 text-xs text-[var(--text-primary)] tabular-nums transition-colors hover:border-[var(--accent)]"
                />
                {maxError !== null ? (
                  <p
                    id="history-filter-max-err"
                    role="alert"
                    className="text-[11px] text-[var(--status-rose-fg)]"
                  >
                    {maxError}
                  </p>
                ) : null}
              </div>
            </div>

            {/* #Tags Multi-Select Chips */}
            {index.allTags.length > 0 ? (
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-[var(--text-secondary)]">Tags</span>
                <div className="flex flex-wrap gap-1.5">
                  {index.allTags.map((tag) => {
                    const active = filters.tags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          toggleTag(tag);
                        }}
                        className={`h-7 rounded-md border px-2 text-xs font-medium transition-colors ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                            : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        #{tag}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Live Filtered Summary Bar (Cashflow-Pure) */}
      <div
        aria-live="polite"
        className={`rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 transition-opacity ${
          isSearchStale ? 'opacity-70' : 'opacity-100'
        }`}
      >
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div>
            <p className="text-xs font-medium text-[var(--text-muted)]">Receipts</p>
            <p className="mt-1 text-lg font-semibold text-[var(--text-primary)] tabular-nums">
              {summary.receiptCount}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-[var(--text-muted)]">Total Outflow</p>
            <MoneyAmount
              paisa={summary.totalOutflowPaisa}
              as="div"
              className="mt-1 text-lg font-semibold text-[var(--status-rose-fg)]"
            />
          </div>
          <div>
            <p className="text-xs font-medium text-[var(--text-muted)]">Total Inflow</p>
            <MoneyAmount
              paisa={summary.totalInflowPaisa}
              as="div"
              className="mt-1 text-lg font-semibold text-[var(--status-emerald-fg)]"
            />
          </div>
          <div>
            <p className="text-xs font-medium text-[var(--text-muted)]">
              {summary.outflowCount > 0 ? 'Avg Expense' : 'Average'}
            </p>
            <MoneyAmount
              paisa={summary.averagePaisa}
              as="div"
              className="mt-1 text-lg font-semibold text-[var(--text-primary)]"
            />
          </div>
        </div>

        {summary.transferTotalPaisa > 0 || summary.otherTotalPaisa > 0 ? (
          <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--border-subtle)] pt-2.5 text-xs text-[var(--text-muted)]">
            <span>Excluded from Outflow/Inflow:</span>
            {summary.transferTotalPaisa > 0 ? (
              <span>
                Transfers:{' '}
                <MoneyAmount
                  paisa={summary.transferTotalPaisa}
                  className="font-semibold text-[var(--text-secondary)]"
                />
              </span>
            ) : null}
            {summary.otherTotalPaisa > 0 ? (
              <span>
                Adjustments/Debt:{' '}
                <MoneyAmount
                  paisa={summary.otherTotalPaisa}
                  className="font-semibold text-[var(--text-secondary)]"
                />
              </span>
            ) : null}
          </p>
        ) : null}
      </div>

      {actionError !== null ? (
        <div
          role="alert"
          className="rounded-xl border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-4 py-3 text-xs text-[var(--status-rose-fg)]"
        >
          {actionError}
        </div>
      ) : null}

      {/* Date-Grouped Chronological Timeline */}
      {!isLoaded ? (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-6 text-center text-sm text-[var(--text-muted)]">
          Loading ledger…
        </div>
      ) : groups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] p-8 text-center">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            {hasAnyTransactions ? 'No Matching Transactions' : 'No Transactions Yet'}
          </h2>
          <p className="mx-auto mt-1.5 max-w-[46ch] text-sm text-[var(--text-secondary)]">
            {hasAnyTransactions
              ? 'Try widening your date range, clearing search keywords, or resetting active filters.'
              : 'Press N anytime or tap New Expense to log your first daily entry offline.'}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {hasAnyTransactions ? (
              <button
                type="button"
                onClick={resetAllFilters}
                className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                Clear Filters
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  openNewExpense();
                }}
                className="h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                Log First Expense
              </button>
            )}
          </div>
        </div>
      ) : (
        <div
          className={`space-y-4 transition-opacity ${isSearchStale ? 'opacity-70' : 'opacity-100'}`}
        >
          {groups.map((group) => (
            <section
              key={group.date}
              aria-label={`Transactions on ${group.date}`}
              className="fp-date-group overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]"
            >
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2.5">
                <h2 className="text-xs font-semibold text-[var(--text-primary)] tabular-nums">
                  {formatDateHeaderLabel(group.date, todayLocalDate)}
                </h2>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  {!isMasked ? (
                    <>
                      {group.spentPaisa > 0 ? (
                        <span className="text-[var(--text-muted)]">
                          Spent:{' '}
                          <MoneyAmount
                            paisa={group.spentPaisa}
                            className="font-semibold text-[var(--text-primary)]"
                          />
                        </span>
                      ) : null}
                      {group.incomePaisa > 0 ? (
                        <span className="text-[var(--text-muted)]">
                          Income:{' '}
                          <MoneyAmount
                            paisa={group.incomePaisa}
                            className="font-semibold text-[var(--status-emerald-fg)]"
                          />
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <MoneyAmount
                      paisa={group.spentPaisa + group.incomePaisa}
                      className="font-semibold text-[var(--text-muted)]"
                    />
                  )}
                </div>
              </header>

              <ul>
                {group.items.map((item) => (
                  <TransactionRow
                    key={item.transaction.id}
                    item={item}
                    timeZone={timeZone}
                    categoryNameById={categoryNameById}
                    onEdit={openEditTransaction}
                    onDelete={handleDelete}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

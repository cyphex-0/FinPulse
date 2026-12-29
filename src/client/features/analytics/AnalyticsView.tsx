import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import type { Transaction } from '../../../shared/schema';
import { BENTO_CARD, BENTO_PULSE_GRID, BENTO_STACK } from '../../components/bento-tokens';
import { AlertTriangleIcon, PieChartIcon, PlusIcon } from '../../components/Icons';
import { useAccountingSnapshot } from '../../hooks/useFinPulseData';
import { useMonth } from '../../month/month-context';
import { usePreferences } from '../../preferences/preferences-context';
import { buildHistorySearchIndex } from '../history/history-filter';
import { useQuickAdd } from '../transactions/quick-add-context';
import {
  buildAnalyticsViewModel,
  resolveDrillDownSelection,
  selectDrillDownRows,
} from './analytics-adapter';
import { AnalyticsDrillDownPanel } from './AnalyticsDrillDownPanel';
import { AnalyticsKpiStrip } from './AnalyticsKpiStrip';
import type { DrillDownKey, TrendWindow } from './analytics-types';
import { ChartErrorBoundary } from './ChartErrorBoundary';
import { WasteDetectorSection } from './WasteDetectorSection';

const AnalyticsChartsSection = lazy(() =>
  import('./charts/AnalyticsChartsSection').then((mod) => ({
    default: mod.AnalyticsChartsSection,
  })),
);

const chartsLoadingSkeleton = (
  <div role="status" aria-live="polite" className={BENTO_STACK}>
    <span className="sr-only">Loading charts…</span>
    <div className={BENTO_PULSE_GRID}>
      <div className="h-[320px] animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
      <div className="h-[320px] animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
    </div>
    <div className={BENTO_PULSE_GRID}>
      <div className="h-[300px] animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
      <div className="h-[300px] animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
    </div>
  </div>
);

export interface AnalyticsViewProps {
  trendWindow?: TrendWindow;
  onSelectTrendWindow?: (window: TrendWindow) => void;
  onOpenCategories?: () => void;
  onOpenGoals?: () => void;
}

export function AnalyticsView({
  trendWindow: controlledWindow,
  onSelectTrendWindow,
  onOpenCategories,
  onOpenGoals,
}: AnalyticsViewProps) {
  const {
    state: { monthKey, monthLabel },
    actions: { setMonthKey },
  } = useMonth();
  const { todayLocalDate } = usePreferences();
  const { data: snapshot, isLoaded } = useAccountingSnapshot();
  const {
    actions: { openNewExpense, openEditTransaction },
  } = useQuickAdd();

  const [internalWindow, setInternalWindow] = useState<TrendWindow>(6);
  const trendWindow = controlledWindow ?? internalWindow;
  const setTrendWindow = (next: TrendWindow) => {
    if (onSelectTrendWindow !== undefined) {
      onSelectTrendWindow(next);
    } else {
      setInternalWindow(next);
    }
  };

  // Minimal selection descriptors only; reset cleanly whenever the Month Switcher changes.
  const [prevMonthKey, setPrevMonthKey] = useState(monthKey);
  const [activeParentId, setActiveParentId] = useState<string | null>(null);
  const [drillDownKey, setDrillDownKey] = useState<DrillDownKey | null>(null);
  if (prevMonthKey !== monthKey) {
    setPrevMonthKey(monthKey);
    setActiveParentId(null);
    setDrillDownKey(null);
  }

  const vm = useMemo(
    () => buildAnalyticsViewModel(snapshot, monthKey, todayLocalDate),
    [snapshot, monthKey, todayLocalDate],
  );

  const historyIndex = useMemo(() => buildHistorySearchIndex(snapshot), [snapshot]);

  const categoryNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const [id, cat] of historyIndex.categoryById) {
      map.set(id, cat.name);
    }
    return map;
  }, [historyIndex.categoryById]);

  const txById = useMemo(() => {
    const map = new Map<string, Transaction>();
    for (const tx of snapshot.transactions) {
      if (tx.deletedAt === null) {
        map.set(tx.id, tx);
      }
    }
    return map;
  }, [snapshot.transactions]);

  const resolvedDrillDown = useMemo(
    () => resolveDrillDownSelection(drillDownKey, vm, txById),
    [drillDownKey, vm, txById],
  );

  const drillDownRows = useMemo(
    () =>
      resolvedDrillDown !== null
        ? selectDrillDownRows(resolvedDrillDown.transactionIds, historyIndex)
        : null,
    [resolvedDrillDown, historyIndex],
  );

  const handleDrillDown = useCallback((nextKey: DrillDownKey) => {
    setDrillDownKey(nextKey);
  }, []);

  const handleCloseDrillDown = useCallback(() => {
    setDrillDownKey(null);
  }, []);

  const handleJumpToMonth = useCallback(
    (targetMonthKey: string) => {
      setMonthKey(targetMonthKey);
    },
    [setMonthKey],
  );

  return (
    <section className={BENTO_STACK}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Analytics
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Offline charts, goal status, and money-waste insights for {monthLabel}.
          </p>
        </div>

        <div
          role="radiogroup"
          aria-label="Multi-month trend window"
          className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-1"
        >
          {([6, 12] as const).map((w) => {
            const active = trendWindow === w;
            return (
              <button
                key={w}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setTrendWindow(w);
                }}
                className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {w === 6 ? '6M' : '1Y'}
              </button>
            );
          })}
        </div>
      </div>

      {!isLoaded ? (
        chartsLoadingSkeleton
      ) : (
        <>
          {vm.reconciliation.hasAnyMismatch ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-4 py-3 text-xs text-[var(--status-amber-fg)]"
            >
              <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                Reconciliation notice: one or more chart sums differed from the KPI strip. Check
                wallet and split-receipt consistency.
              </p>
            </div>
          ) : null}

          <AnalyticsKpiStrip kpis={vm.kpis} />

          {!vm.hasAnyHistoricalData ? (
            <div className={`${BENTO_CARD} flex flex-col items-center gap-3 py-10 text-center`}>
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--surface-panel)] text-[var(--text-muted)]">
                <PieChartIcon className="h-5 w-5" />
              </span>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                No Analytics Data Yet
              </h2>
              <p className="max-w-[52ch] text-sm text-[var(--text-secondary)]">
                Log your first income or expense to unlock offline category donuts, daily spike
                highlights, money-waste insights, and 6M/1Y wealth curves.
              </p>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    openNewExpense();
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                >
                  <PlusIcon className="h-4 w-4" />
                  <span>Log First Expense</span>
                </button>
                {onOpenCategories !== undefined ? (
                  <button
                    type="button"
                    onClick={onOpenCategories}
                    className="inline-flex min-h-[40px] items-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  >
                    Manage Categories
                  </button>
                ) : null}
                {onOpenGoals !== undefined ? (
                  <button
                    type="button"
                    onClick={onOpenGoals}
                    className="inline-flex min-h-[40px] items-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  >
                    Set Monthly Goals
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <>
              {vm.isMonthEmpty ? (
                <div className={`${BENTO_CARD} flex flex-wrap items-center justify-between gap-3`}>
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                      No activity in {monthLabel}
                    </h2>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      Monthly charts appear once you log entries for this month. Multi-month trends
                      remain visible below.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      openNewExpense();
                    }}
                    className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                  >
                    <PlusIcon className="h-3.5 w-3.5" />
                    <span>Add Expense</span>
                  </button>
                </div>
              ) : null}

              <ChartErrorBoundary title="Charts could not be rendered right now.">
                <Suspense fallback={chartsLoadingSkeleton}>
                  <AnalyticsChartsSection
                    vm={vm}
                    trendWindow={trendWindow}
                    activeParentId={activeParentId}
                    selectedKey={drillDownKey}
                    onSelectParent={setActiveParentId}
                    onDrillDown={handleDrillDown}
                  />
                </Suspense>
              </ChartErrorBoundary>

              {!vm.isMonthEmpty ? (
                <WasteDetectorSection
                  vm={vm}
                  categoryNameById={categoryNameById}
                  selectedKey={drillDownKey}
                  onDrillDown={handleDrillDown}
                  onEditExpense={openEditTransaction}
                />
              ) : null}

              {resolvedDrillDown !== null && drillDownRows !== null ? (
                <AnalyticsDrillDownPanel
                  resolved={resolvedDrillDown}
                  rows={drillDownRows}
                  categoryNameById={categoryNameById}
                  onJumpToMonth={handleJumpToMonth}
                  onClose={handleCloseDrillDown}
                />
              ) : null}
            </>
          )}
        </>
      )}
    </section>
  );
}

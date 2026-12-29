import { useMemo, useRef, type MouseEvent } from 'react';
import type { Chart as ChartJS, ChartData, ChartOptions, TooltipItem } from 'chart.js';
import { Doughnut, getElementAtEvent } from 'react-chartjs-2';
import { BENTO_CARD, BENTO_HEADING, BENTO_META } from '../../../components/bento-tokens';
import { ChevronLeftIcon, PieChartIcon } from '../../../components/Icons';
import { MoneyAmount } from '../../../components/MoneyAmount';
import { usePreferences } from '../../../preferences/preferences-context';
import { usePrivacyMask } from '../../../privacy/privacy-context';
import { PRIVACY_MASK_TEXT } from '../../../privacy/privacy-store';
import { buildCategoryDonutSeries } from '../analytics-adapter';
import type { CategoryBreakdownNode } from '../../../../shared/accounting/types';
import type { DrillDownKey } from '../analytics-types';
import { formatMaskedTooltipLabel, paisaToChartTaka } from './analytics-chart-utils';
import type { AnalyticsChartTheme } from './analytics-theme';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

export interface CategoryDonutChartProps {
  categoryBreakdown: readonly CategoryBreakdownNode[];
  activeParentId: string | null;
  selectedKey: DrillDownKey | null;
  theme: AnalyticsChartTheme;
  onSelectParent: (parentId: string | null) => void;
  onDrillDown: (key: DrillDownKey) => void;
}

export function CategoryDonutChart({
  categoryBreakdown,
  activeParentId,
  selectedKey,
  theme,
  onSelectParent,
  onDrillDown,
}: CategoryDonutChartProps) {
  const chartRef = useRef<ChartJS<'doughnut'> | undefined>(undefined);
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { formatOptions } = usePreferences();
  const reducedMotion = usePrefersReducedMotion();

  const series = useMemo(
    () => buildCategoryDonutSeries(categoryBreakdown, activeParentId),
    [categoryBreakdown, activeParentId],
  );

  const data = useMemo<ChartData<'doughnut'>>(() => {
    const colors = series.slices.map(
      (_, idx) => theme.categoryPalette[idx % theme.categoryPalette.length] ?? theme.slate,
    );
    return {
      labels: series.slices.map((s) => s.name),
      datasets: [
        {
          label: series.level === 'parent' ? 'Parent Categories' : 'Sub-Categories',
          data: series.slices.map((s) => paisaToChartTaka(s.amountPaisa)),
          backgroundColor: colors,
          borderColor: theme.surfaceElevated,
          borderWidth: 2,
          hoverOffset: 6,
        },
      ],
    };
  }, [series, theme]);

  const options = useMemo<ChartOptions<'doughnut'>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      animation: reducedMotion ? false : { duration: 180 },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: theme.tooltipBg,
          titleColor: theme.tooltipFg,
          bodyColor: theme.tooltipFg,
          borderColor: theme.tooltipBorder,
          borderWidth: 1,
          padding: 10,
          callbacks: {
            title: (items: TooltipItem<'doughnut'>[]) => items[0]?.label ?? '',
            label: (item: TooltipItem<'doughnut'>) => {
              const slice = series.slices[item.dataIndex];
              if (slice === undefined) {
                return isMasked ? PRIVACY_MASK_TEXT : '';
              }
              const pct = Number.isInteger(slice.percentOfExpense)
                ? String(slice.percentOfExpense)
                : slice.percentOfExpense.toFixed(1);
              return formatMaskedTooltipLabel(
                slice.name,
                slice.amountPaisa,
                isMasked,
                formatOptions,
                `(${pct}%)`,
              );
            },
          },
        },
      },
    }),
    [series, isMasked, formatOptions, theme, reducedMotion],
  );

  const activateSlice = (sliceId: string) => {
    if (series.level === 'parent') {
      onSelectParent(sliceId);
      onDrillDown({ kind: 'category_parent', categoryId: sliceId });
    } else if (series.activeParentId !== null) {
      onDrillDown({
        kind: 'category_sub',
        parentId: series.activeParentId,
        subCategoryId: sliceId,
      });
    }
  };

  const handleCanvasClick = (event: MouseEvent<HTMLCanvasElement>) => {
    const chart = chartRef.current;
    if (chart === undefined) {
      return;
    }
    const hits = getElementAtEvent(chart, event);
    const first = hits[0];
    if (first === undefined) {
      return;
    }
    const slice = series.slices[first.index];
    if (slice !== undefined) {
      activateSlice(slice.id);
    }
  };

  return (
    <article className={`${BENTO_CARD} flex flex-col gap-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className={BENTO_HEADING}>Category Breakdown</h2>
          <p className={BENTO_META}>
            {series.level === 'parent'
              ? 'Tap any parent slice to drill into sub-categories.'
              : 'Sub-categories counted by receipt line item.'}
          </p>
        </div>

        {series.level === 'sub' && series.activeParentName !== null ? (
          <nav aria-label="Category drill-down breadcrumb" className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                onSelectParent(null);
              }}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
            >
              <ChevronLeftIcon className="h-3.5 w-3.5" />
              <span>All Categories</span>
            </button>
            <span className="truncate text-xs font-medium text-[var(--text-secondary)]">
              › {series.activeParentName}
            </span>
          </nav>
        ) : null}
      </div>

      {series.slices.length === 0 ? (
        <div className="flex h-[240px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 text-center">
          <PieChartIcon className="h-6 w-6 text-[var(--text-muted)]" />
          <p className="text-xs text-[var(--text-muted)]">
            No On-Budget expenses in this month yet.
          </p>
        </div>
      ) : (
        <div className="grid min-w-0 grid-cols-1 items-center gap-4 sm:grid-cols-12">
          <div className="relative h-[220px] w-full min-w-0 sm:col-span-5">
            <Doughnut
              ref={chartRef}
              data={data}
              options={options}
              onClick={handleCanvasClick}
              aria-label={
                isMasked
                  ? 'Category breakdown donut chart, amounts hidden'
                  : `Category breakdown donut chart showing ${String(series.slices.length)} ${
                      series.level === 'parent' ? 'parent categories' : 'sub-categories'
                    }`
              }
              role="img"
            />
          </div>

          <ul className="min-w-0 space-y-1.5 sm:col-span-7" aria-label="Category slices">
            {series.slices.map((slice, idx) => {
              const color =
                theme.categoryPalette[idx % theme.categoryPalette.length] ?? theme.slate;
              const isSelected =
                (series.level === 'parent' &&
                  selectedKey?.kind === 'category_parent' &&
                  selectedKey.categoryId === slice.id) ||
                (series.level === 'sub' &&
                  selectedKey?.kind === 'category_sub' &&
                  selectedKey.subCategoryId === slice.id);
              const pct = Number.isInteger(slice.percentOfExpense)
                ? String(slice.percentOfExpense)
                : slice.percentOfExpense.toFixed(1);

              return (
                <li key={slice.id} className="min-w-0">
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      activateSlice(slice.id);
                    }}
                    className={`flex min-h-[40px] w-full min-w-0 items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-left text-xs transition-colors ${
                      isSelected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                        : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: color }}
                      />
                      <span className="truncate font-medium">{slice.name}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
                      <MoneyAmount paisa={slice.amountPaisa} className="font-semibold" />
                      {!isMasked ? (
                        <span className="text-[11px] text-[var(--text-muted)]">({pct}%)</span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </article>
  );
}

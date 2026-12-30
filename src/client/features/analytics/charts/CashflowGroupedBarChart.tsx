import { useMemo, useRef, type MouseEvent } from 'react';
import type { Chart as ChartJS, ChartData, ChartOptions, TooltipItem } from 'chart.js';
import { Bar, getElementAtEvent } from 'react-chartjs-2';
import { BENTO_CARD, BENTO_HEADING, BENTO_META } from '../../../components/bento-tokens';
import { AnalyticsIcon } from '../../../components/Icons';
import { MoneyAmount } from '../../../components/MoneyAmount';
import { usePreferences } from '../../../preferences/preferences-context';
import { usePrivacyMask } from '../../../privacy/privacy-context';
import { PRIVACY_MASK_TEXT } from '../../../privacy/privacy-store';
import type { CashflowBarItem, DrillDownKey } from '../analytics-types';
import {
  createValueAxisTickFormatter,
  formatMaskedTooltipLabel,
  paisaToChartTaka,
  resolveDataLabelText,
} from './analytics-chart-utils';
import type { AnalyticsChartTheme } from './analytics-theme';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

export interface CashflowGroupedBarChartProps {
  monthKey: string;
  bars: readonly CashflowBarItem[];
  offBudgetIncomePaisa: number;
  selectedKey: DrillDownKey | null;
  theme: AnalyticsChartTheme;
  onDrillDown: (key: DrillDownKey) => void;
}

export function CashflowGroupedBarChart({
  monthKey,
  bars,
  offBudgetIncomePaisa,
  selectedKey,
  theme,
  onDrillDown,
}: CashflowGroupedBarChartProps) {
  const chartRef = useRef<ChartJS<'bar'> | undefined>(undefined);
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { formatOptions } = usePreferences();
  const reducedMotion = usePrefersReducedMotion();

  const hasData = bars.some((b) => b.amountPaisa !== 0);
  const hasNegative = !isMasked && bars.some((b) => b.amountPaisa < 0);

  const dataLabels = useMemo(
    () => bars.map((b) => resolveDataLabelText(b.amountPaisa, isMasked, formatOptions)),
    [bars, isMasked, formatOptions],
  );

  const data = useMemo<ChartData<'bar'>>(
    () => ({
      labels: bars.map((b) => b.label),
      datasets: [
        {
          label: 'Amount',
          data: bars.map((b) =>
            paisaToChartTaka(isMasked ? Math.abs(b.amountPaisa) : b.amountPaisa),
          ),
          backgroundColor: bars.map((b) => {
            if (b.metric === 'income') return theme.emerald;
            if (b.metric === 'expense') return theme.rose;
            if (isMasked) return theme.blue;
            return b.amountPaisa >= 0 ? theme.blue : theme.amber;
          }),
          borderRadius: 6,
          maxBarThickness: 56,
        },
      ],
    }),
    [bars, theme, isMasked],
  );

  const options = useMemo<ChartOptions<'bar'>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      animation: reducedMotion ? false : { duration: 180 },
      layout: {
        padding: {
          top: 24,
          bottom: hasNegative ? 24 : 6,
        },
      },
      plugins: {
        legend: { display: false },
        fpMaskedDataLabels: {
          enabled: true,
          isMasked,
          labels: dataLabels,
          textColor: theme.textPrimary,
          axis: 'x',
          fontFamily: theme.fontFamily,
        },
        tooltip: {
          backgroundColor: theme.tooltipBg,
          titleColor: theme.tooltipFg,
          bodyColor: theme.tooltipFg,
          borderColor: theme.tooltipBorder,
          borderWidth: 1,
          padding: 10,
          callbacks: {
            title: (items: TooltipItem<'bar'>[]) => items[0]?.label ?? '',
            label: (item: TooltipItem<'bar'>) => {
              const bar = bars[item.dataIndex];
              if (bar === undefined) {
                return isMasked ? PRIVACY_MASK_TEXT : '';
              }
              return formatMaskedTooltipLabel(bar.label, bar.amountPaisa, isMasked, formatOptions);
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: theme.textSecondary,
            font: { family: theme.fontFamily, size: 11 },
          },
        },
        y: {
          grace: '12%',
          grid: { color: theme.gridLine },
          ticks: {
            color: theme.textMuted,
            font: { family: theme.fontFamily, size: 10 },
            maxTicksLimit: 5,
            callback: createValueAxisTickFormatter(isMasked, formatOptions),
          },
        },
      },
    }),
    [bars, dataLabels, hasNegative, isMasked, formatOptions, theme, reducedMotion],
  );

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
    const bar = bars[first.index];
    if (bar !== undefined && bar.transactionIds.length > 0) {
      onDrillDown({ kind: 'cashflow_bar', metric: bar.metric, monthKey });
    }
  };

  return (
    <article className={`${BENTO_CARD} flex flex-col gap-4`}>
      <div className="min-w-0">
        <h2 className={BENTO_HEADING}>Income vs. Expense vs. Savings</h2>
        <p className={BENTO_META}>
          Selected month cashflow summary matching KPI totals 1:1.
          {offBudgetIncomePaisa > 0 ? (
            <>
              {' '}
              Includes <MoneyAmount paisa={offBudgetIncomePaisa} className="font-semibold" /> earned
              directly into Savings/Investments.
            </>
          ) : null}
        </p>
      </div>

      {!hasData ? (
        <div className="flex h-[240px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 text-center">
          <AnalyticsIcon className="h-6 w-6 text-[var(--text-muted)]" />
          <p className="text-xs text-[var(--text-muted)]">No cashflow activity recorded yet.</p>
        </div>
      ) : (
        <>
          <div className="relative h-[240px] w-full min-w-0">
            <Bar
              ref={chartRef}
              data={data}
              options={options}
              onClick={handleCanvasClick}
              role="img"
              aria-label={
                isMasked
                  ? 'Income, Expense, and Net Savings bar chart, amounts hidden'
                  : 'Income vs Expense vs Net Savings bar chart'
              }
            />
          </div>

          <div className="flex flex-wrap gap-2 border-t border-[var(--border-subtle)] pt-3">
            {bars.map((bar) => {
              const isSelected =
                selectedKey?.kind === 'cashflow_bar' &&
                selectedKey.metric === bar.metric &&
                selectedKey.monthKey === monthKey;
              return (
                <button
                  key={bar.metric}
                  type="button"
                  aria-pressed={isSelected}
                  disabled={bar.transactionIds.length === 0}
                  onClick={() => {
                    onDrillDown({ kind: 'cashflow_bar', metric: bar.metric, monthKey });
                  }}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium tabular-nums transition-colors disabled:opacity-45 ${
                    isSelected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <span>{bar.label}:</span>
                  <MoneyAmount paisa={bar.amountPaisa} className="font-semibold" />
                </button>
              );
            })}
          </div>
        </>
      )}
    </article>
  );
}

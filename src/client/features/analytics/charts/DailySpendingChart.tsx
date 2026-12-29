import { useMemo, useRef, type MouseEvent } from 'react';
import type { Chart as ChartJS, ChartData, ChartOptions, TooltipItem } from 'chart.js';
import { Chart, getElementAtEvent } from 'react-chartjs-2';
import type { DailyTrendPoint } from '../../../../shared/accounting/types';
import type { Paisa } from '../../../../shared/money';
import { BENTO_CARD, BENTO_HEADING, BENTO_META } from '../../../components/bento-tokens';
import { AlertTriangleIcon, AnalyticsIcon } from '../../../components/Icons';
import { MoneyAmount } from '../../../components/MoneyAmount';
import { usePreferences } from '../../../preferences/preferences-context';
import { usePrivacyMask } from '../../../privacy/privacy-context';
import { PRIVACY_MASK_TEXT } from '../../../privacy/privacy-store';
import type { DrillDownKey } from '../analytics-types';
import {
  createValueAxisTickFormatter,
  formatMaskedTooltipLabel,
  paisaToChartTaka,
} from './analytics-chart-utils';
import type { AnalyticsChartTheme } from './analytics-theme';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

export interface DailySpendingChartProps {
  dailyTrend: readonly DailyTrendPoint[];
  referenceLabel: string;
  referenceLinePaisa: Paisa;
  spikeDays: readonly DailyTrendPoint[];
  selectedKey: DrillDownKey | null;
  theme: AnalyticsChartTheme;
  onDrillDown: (key: DrillDownKey) => void;
}

export function DailySpendingChart({
  dailyTrend,
  referenceLabel,
  referenceLinePaisa,
  spikeDays,
  selectedKey,
  theme,
  onDrillDown,
}: DailySpendingChartProps) {
  const chartRef = useRef<ChartJS<'bar' | 'line'> | undefined>(undefined);
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { formatOptions } = usePreferences();
  const reducedMotion = usePrefersReducedMotion();

  const hasSpending = dailyTrend.some((pt) => pt.amountPaisa > 0);
  const refTaka = paisaToChartTaka(referenceLinePaisa);

  const data = useMemo<ChartData<'bar' | 'line'>>(
    () => ({
      labels: dailyTrend.map((pt) => String(pt.dayOfMonth)),
      datasets: [
        {
          type: 'bar',
          label: 'Daily Spend',
          data: dailyTrend.map((pt) => paisaToChartTaka(pt.amountPaisa)),
          backgroundColor: dailyTrend.map((pt) => {
            const isSelected = selectedKey?.kind === 'daily_point' && selectedKey.date === pt.date;
            if (isSelected) {
              return theme.accent;
            }
            return pt.isSpike ? theme.rose : theme.blue;
          }),
          borderRadius: 4,
          maxBarThickness: 18,
          order: 2,
        },
        {
          type: 'line',
          label: referenceLabel,
          data: dailyTrend.map(() => refTaka),
          borderColor: theme.amber,
          borderWidth: 2,
          borderDash: [6, 4],
          pointRadius: 0,
          pointHoverRadius: 0,
          fill: false,
          order: 1,
        },
      ],
    }),
    [dailyTrend, referenceLabel, refTaka, selectedKey, theme],
  );

  const options = useMemo<ChartOptions<'bar' | 'line'>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      animation: reducedMotion ? false : { duration: 180 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: true,
          position: 'top',
          align: 'end',
          labels: {
            color: theme.textSecondary,
            boxWidth: 12,
            boxHeight: 8,
            font: { family: theme.fontFamily, size: 11 },
          },
        },
        tooltip: {
          backgroundColor: theme.tooltipBg,
          titleColor: theme.tooltipFg,
          bodyColor: theme.tooltipFg,
          borderColor: theme.tooltipBorder,
          borderWidth: 1,
          padding: 10,
          callbacks: {
            title: (items: TooltipItem<'bar' | 'line'>[]) => {
              const first = items[0];
              if (first === undefined) {
                return '';
              }
              const pt = dailyTrend[first.dataIndex];
              if (pt === undefined) {
                return '';
              }
              return pt.isSpike ? `${pt.date} · Spike day` : pt.date;
            },
            label: (item: TooltipItem<'bar' | 'line'>) => {
              if (item.datasetIndex === 1) {
                return formatMaskedTooltipLabel(
                  referenceLabel,
                  referenceLinePaisa,
                  isMasked,
                  formatOptions,
                );
              }
              const pt = dailyTrend[item.dataIndex];
              if (pt === undefined) {
                return isMasked ? PRIVACY_MASK_TEXT : '';
              }
              return formatMaskedTooltipLabel(
                'Daily Spend',
                pt.amountPaisa,
                isMasked,
                formatOptions,
              );
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: theme.textMuted,
            font: { family: theme.fontFamily, size: 10 },
            maxRotation: 0,
            autoSkip: true,
          },
        },
        y: {
          beginAtZero: true,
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
    [dailyTrend, referenceLabel, referenceLinePaisa, isMasked, formatOptions, theme, reducedMotion],
  );

  const handleCanvasClick = (event: MouseEvent<HTMLCanvasElement>) => {
    const chart = chartRef.current;
    if (chart === undefined) {
      return;
    }
    const hits = getElementAtEvent(chart, event);
    const barHit = hits.find((h) => h.datasetIndex === 0) ?? hits[0];
    if (barHit === undefined) {
      return;
    }
    const pt = dailyTrend[barHit.index];
    if (pt !== undefined && pt.transactionIds.length > 0) {
      onDrillDown({ kind: 'daily_point', date: pt.date });
    }
  };

  return (
    <article className={`${BENTO_CARD} flex flex-col gap-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className={BENTO_HEADING}>Daily Spending Trend</h2>
          <p className={BENTO_META}>
            Dashed line: {referenceLabel}{' '}
            <MoneyAmount
              paisa={referenceLinePaisa}
              className="font-semibold text-[var(--text-secondary)]"
            />
            . Tap any bar to inspect that day.
          </p>
        </div>

        {spikeDays.length > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--status-rose-fg)] tabular-nums">
            <AlertTriangleIcon className="h-3.5 w-3.5 shrink-0" />
            <span>
              {String(spikeDays.length)} spike {spikeDays.length === 1 ? 'day' : 'days'} (&gt;1.5×)
            </span>
          </span>
        ) : null}
      </div>

      {!hasSpending ? (
        <div className="flex h-[240px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 text-center">
          <AnalyticsIcon className="h-6 w-6 text-[var(--text-muted)]" />
          <p className="text-xs text-[var(--text-muted)]">
            No daily spending recorded for this month.
          </p>
        </div>
      ) : (
        <>
          <div className="relative h-[240px] w-full min-w-0">
            <Chart
              ref={chartRef}
              type="bar"
              data={data}
              options={options}
              onClick={handleCanvasClick}
              role="img"
              aria-label={
                isMasked
                  ? 'Daily spending bar chart, amounts hidden'
                  : `Daily spending trend chart with ${String(spikeDays.length)} highlighted spike days`
              }
            />
          </div>

          {spikeDays.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-3">
              <span className="text-[11px] font-medium text-[var(--text-muted)]">Spike days:</span>
              {spikeDays.map((pt) => {
                const isSelected =
                  selectedKey?.kind === 'daily_point' && selectedKey.date === pt.date;
                return (
                  <button
                    key={pt.date}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      onDrillDown({ kind: 'daily_point', date: pt.date });
                    }}
                    className={`inline-flex min-h-[32px] items-center gap-1 rounded-md border px-2 text-[11px] font-semibold tabular-nums transition-colors ${
                      isSelected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                        : 'border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)] hover:brightness-95 dark:hover:brightness-110'
                    }`}
                  >
                    <span>Day {String(pt.dayOfMonth)}</span>
                    <span>·</span>
                    <MoneyAmount paisa={pt.amountPaisa} />
                  </button>
                );
              })}
            </div>
          ) : null}
        </>
      )}
    </article>
  );
}

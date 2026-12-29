import { useMemo, useRef, type MouseEvent } from 'react';
import type { Chart as ChartJS, ChartData, ChartOptions, TooltipItem } from 'chart.js';
import { Bar, getElementAtEvent } from 'react-chartjs-2';
import type { MultiMonthTrendPoint } from '../../../../shared/accounting/types';
import { BENTO_CARD, BENTO_HEADING, BENTO_META } from '../../../components/bento-tokens';
import { AlertTriangleIcon, CheckCircleIcon, ScaleIcon } from '../../../components/Icons';
import { formatMonthLabel } from '../../../month/month-state';
import { usePreferences } from '../../../preferences/preferences-context';
import { usePrivacyMask } from '../../../privacy/privacy-context';
import { PRIVACY_MASK_TEXT } from '../../../privacy/privacy-store';
import { classifyGoalBarStatus } from '../analytics-adapter';
import type { DrillDownKey } from '../analytics-types';
import {
  createValueAxisTickFormatter,
  formatMaskedTooltipLabel,
  paisaToChartTaka,
} from './analytics-chart-utils';
import { getGoalToneColor, type AnalyticsChartTheme } from './analytics-theme';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

export interface GoalNeutralizationChartProps {
  points: readonly MultiMonthTrendPoint[];
  windowMonths: 6 | 12;
  selectedKey: DrillDownKey | null;
  theme: AnalyticsChartTheme;
  onDrillDown: (key: DrillDownKey) => void;
}

export function GoalNeutralizationChart({
  points,
  windowMonths,
  selectedKey,
  theme,
  onDrillDown,
}: GoalNeutralizationChartProps) {
  const chartRef = useRef<ChartJS<'bar'> | undefined>(undefined);
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { formatOptions } = usePreferences();
  const reducedMotion = usePrefersReducedMotion();

  const data = useMemo<ChartData<'bar'>>(
    () => ({
      labels: points.map((p) => formatMonthLabel(p.monthKey)),
      datasets: [
        {
          label: 'On-Budget Expense',
          data: points.map((p) => paisaToChartTaka(p.onBudgetExpensePaisa)),
          backgroundColor: points.map((p) =>
            getGoalToneColor(theme, classifyGoalBarStatus(p.goalBarStatus).tone),
          ),
          borderColor: points.map((p) =>
            selectedKey?.kind === 'goal_month' && selectedKey.monthKey === p.monthKey
              ? theme.textPrimary
              : 'transparent',
          ),
          borderWidth: points.map((p) =>
            selectedKey?.kind === 'goal_month' && selectedKey.monthKey === p.monthKey ? 2 : 0,
          ),
          borderRadius: 6,
          maxBarThickness: 36,
        },
      ],
    }),
    [points, selectedKey, theme],
  );

  const options = useMemo<ChartOptions<'bar'>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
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
            title: (items: TooltipItem<'bar'>[]) => {
              const first = items[0];
              if (first === undefined) return '';
              const pt = points[first.dataIndex];
              if (pt === undefined) return '';
              return `${formatMonthLabel(pt.monthKey)} · ${classifyGoalBarStatus(pt.goalBarStatus).label}`;
            },
            label: (item: TooltipItem<'bar'>) => {
              const pt = points[item.dataIndex];
              if (pt === undefined) return isMasked ? PRIVACY_MASK_TEXT : '';
              return formatMaskedTooltipLabel(
                'On-Budget Expense',
                pt.onBudgetExpensePaisa,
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
    [points, isMasked, formatOptions, theme, reducedMotion],
  );

  const handleCanvasClick = (event: MouseEvent<HTMLCanvasElement>) => {
    const chart = chartRef.current;
    if (chart === undefined) return;
    const hits = getElementAtEvent(chart, event);
    const first = hits[0];
    if (first === undefined) return;
    const pt = points[first.index];
    if (pt !== undefined && pt.onBudgetExpensePaisa > 0) {
      onDrillDown({ kind: 'goal_month', monthKey: pt.monthKey });
    }
  };

  return (
    <article className={`${BENTO_CARD} flex flex-col gap-4`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className={BENTO_HEADING}>
            Goal &amp; Neutralization Status ({String(windowMonths)}M)
          </h2>
          <p className={BENTO_META}>
            Color-coded monthly spending with status icons. Tap any bar to inspect that month.
          </p>
        </div>

        <ul
          className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium"
          aria-label="Goal status legend"
        >
          <li className="inline-flex items-center gap-1 rounded-full border border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] px-2 py-0.5 text-[var(--status-emerald-fg)]">
            <CheckCircleIcon className="h-3 w-3 shrink-0" />
            <span>On Track</span>
          </li>
          <li className="inline-flex items-center gap-1 rounded-full border border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] px-2 py-0.5 text-[var(--status-slate-fg)]">
            <ScaleIcon className="h-3 w-3 shrink-0" />
            <span>Neutralized</span>
          </li>
          <li className="inline-flex items-center gap-1 rounded-full border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-2 py-0.5 text-[var(--status-amber-fg)]">
            <ScaleIcon className="h-3 w-3 shrink-0" />
            <span>Partial</span>
          </li>
          <li className="inline-flex items-center gap-1 rounded-full border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-2 py-0.5 text-[var(--status-rose-fg)]">
            <AlertTriangleIcon className="h-3 w-3 shrink-0" />
            <span>Over / Unadjusted</span>
          </li>
          <li className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2 py-0.5 text-[var(--text-secondary)]">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[var(--text-muted)]" />
            <span>No Limit</span>
          </li>
        </ul>
      </div>

      <div className="relative h-[240px] w-full min-w-0">
        <Bar
          ref={chartRef}
          data={data}
          options={options}
          onClick={handleCanvasClick}
          role="img"
          aria-label={
            isMasked
              ? 'Multi-month goal and neutralization status chart, amounts hidden'
              : `Multi-month goal and neutralization status over ${String(windowMonths)} months`
          }
        />
      </div>

      <div className="flex flex-wrap gap-1.5 border-t border-[var(--border-subtle)] pt-3">
        {points.map((pt) => {
          const meta = classifyGoalBarStatus(pt.goalBarStatus);
          const isSelected =
            selectedKey?.kind === 'goal_month' && selectedKey.monthKey === pt.monthKey;
          const badgeTone =
            meta.tone === 'emerald'
              ? 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
              : meta.tone === 'blue'
                ? 'border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] text-[var(--status-slate-fg)]'
                : meta.tone === 'amber'
                  ? 'border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] text-[var(--status-amber-fg)]'
                  : meta.tone === 'rose'
                    ? 'border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-muted)]';
          return (
            <button
              key={pt.monthKey}
              type="button"
              aria-pressed={isSelected}
              disabled={pt.onBudgetExpensePaisa === 0}
              onClick={() => {
                onDrillDown({ kind: 'goal_month', monthKey: pt.monthKey });
              }}
              className={`inline-flex min-h-[30px] items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors disabled:opacity-45 ${
                isSelected ? 'ring-2 ring-[var(--focus-ring)]' : ''
              } ${badgeTone}`}
            >
              {meta.hasBalanceIcon ? (
                <ScaleIcon className="h-3 w-3 shrink-0" />
              ) : meta.tone === 'rose' ? (
                <AlertTriangleIcon className="h-3 w-3 shrink-0" />
              ) : meta.tone === 'emerald' ? (
                <CheckCircleIcon className="h-3 w-3 shrink-0" />
              ) : null}
              <span>{formatMonthLabel(pt.monthKey)}</span>
              <span className="opacity-80">· {meta.shortLabel}</span>
            </button>
          );
        })}
      </div>
    </article>
  );
}

import { useMemo } from 'react';
import type { ChartData, ChartOptions, TooltipItem } from 'chart.js';
import { Line } from 'react-chartjs-2';
import type { MultiMonthTrendPoint } from '../../../../shared/accounting/types';
import {
  BENTO_CARD,
  BENTO_HEADING,
  BENTO_META,
  BENTO_PULSE_GRID,
} from '../../../components/bento-tokens';
import { formatMonthLabel } from '../../../month/month-state';
import { usePreferences } from '../../../preferences/preferences-context';
import { usePrivacyMask } from '../../../privacy/privacy-context';
import { PRIVACY_MASK_TEXT } from '../../../privacy/privacy-store';
import {
  createValueAxisTickFormatter,
  formatMaskedTooltipLabel,
  paisaToChartTaka,
} from './analytics-chart-utils';
import type { AnalyticsChartTheme } from './analytics-theme';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

export interface MultiMonthTrendChartsProps {
  points: readonly MultiMonthTrendPoint[];
  windowMonths: 6 | 12;
  theme: AnalyticsChartTheme;
}

export function MultiMonthTrendCharts({ points, windowMonths, theme }: MultiMonthTrendChartsProps) {
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { formatOptions } = usePreferences();
  const reducedMotion = usePrefersReducedMotion();

  const labels = useMemo(() => points.map((p) => formatMonthLabel(p.monthKey)), [points]);

  const incomeExpenseData = useMemo<ChartData<'line'>>(
    () => ({
      labels,
      datasets: [
        {
          label: 'Total Income',
          data: points.map((p) => paisaToChartTaka(p.totalIncomePaisa)),
          borderColor: theme.emerald,
          backgroundColor: theme.emeraldSoft,
          borderWidth: 2.25,
          tension: 0.25,
          pointRadius: 3,
          pointHoverRadius: 5,
          fill: false,
        },
        {
          label: 'On-Budget Expense',
          data: points.map((p) => paisaToChartTaka(p.onBudgetExpensePaisa)),
          borderColor: theme.rose,
          backgroundColor: theme.roseSoft,
          borderWidth: 2.25,
          tension: 0.25,
          pointRadius: 3,
          pointHoverRadius: 5,
          fill: false,
        },
      ],
    }),
    [labels, points, theme],
  );

  const incomeExpenseOptions = useMemo<ChartOptions<'line'>>(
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
            label: (item: TooltipItem<'line'>) => {
              const pt = points[item.dataIndex];
              if (pt === undefined) return isMasked ? PRIVACY_MASK_TEXT : '';
              const paisa = item.datasetIndex === 0 ? pt.totalIncomePaisa : pt.onBudgetExpensePaisa;
              const name = item.datasetIndex === 0 ? 'Total Income' : 'On-Budget Expense';
              return formatMaskedTooltipLabel(name, paisa, isMasked, formatOptions);
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: theme.textMuted, font: { family: theme.fontFamily, size: 10 } },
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

  const wealthCurveData = useMemo<ChartData<'line'>>(
    () => ({
      labels,
      datasets: [
        {
          label: 'Total Wealth',
          data: points.map((p) => paisaToChartTaka(p.cumulativeTotalWealthSavingsPaisa)),
          borderColor: theme.accent,
          backgroundColor: theme.emeraldSoft,
          borderWidth: 2.5,
          tension: 0.25,
          pointRadius: 3,
          pointHoverRadius: 5,
          fill: true,
        },
        {
          label: 'Liquid Savings',
          data: points.map((p) => paisaToChartTaka(p.cumulativeLiquidSavingsPaisa)),
          borderColor: theme.blue,
          backgroundColor: theme.blueSoft,
          borderWidth: 2,
          borderDash: [5, 4],
          tension: 0.25,
          pointRadius: 3,
          pointHoverRadius: 5,
          fill: false,
        },
      ],
    }),
    [labels, points, theme],
  );

  const wealthCurveOptions = useMemo<ChartOptions<'line'>>(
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
            label: (item: TooltipItem<'line'>) => {
              const pt = points[item.dataIndex];
              if (pt === undefined) return isMasked ? PRIVACY_MASK_TEXT : '';
              const paisa =
                item.datasetIndex === 0
                  ? pt.cumulativeTotalWealthSavingsPaisa
                  : pt.cumulativeLiquidSavingsPaisa;
              const name = item.datasetIndex === 0 ? 'Total Wealth' : 'Liquid Savings';
              return formatMaskedTooltipLabel(name, paisa, isMasked, formatOptions);
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: theme.textMuted, font: { family: theme.fontFamily, size: 10 } },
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

  return (
    <div className={BENTO_PULSE_GRID}>
      <article className={`${BENTO_CARD} flex flex-col gap-3`}>
        <div className="min-w-0">
          <h2 className={BENTO_HEADING}>Income vs. Expense Trend ({String(windowMonths)}M)</h2>
          <p className={BENTO_META}>Total Income (incl. Off-Budget) vs. On-Budget Expense.</p>
        </div>
        <div className="relative h-[240px] w-full min-w-0">
          <Line
            data={incomeExpenseData}
            options={incomeExpenseOptions}
            role="img"
            aria-label={
              isMasked
                ? 'Income vs expense trend chart, amounts hidden'
                : `Income vs expense trend over ${String(windowMonths)} months`
            }
          />
        </div>
      </article>

      <article className={`${BENTO_CARD} flex flex-col gap-3`}>
        <div className="min-w-0">
          <h2 className={BENTO_HEADING}>Cumulative Wealth Growth ({String(windowMonths)}M)</h2>
          <p className={BENTO_META}>
            Total Wealth (Liquid + Investments) vs. Liquid Savings (dashed).
          </p>
        </div>
        <div className="relative h-[240px] w-full min-w-0">
          <Line
            data={wealthCurveData}
            options={wealthCurveOptions}
            role="img"
            aria-label={
              isMasked
                ? 'Cumulative wealth and liquid savings growth curve, amounts hidden'
                : `Cumulative wealth and liquid savings over ${String(windowMonths)} months`
            }
          />
        </div>
      </article>
    </div>
  );
}

import { useMemo, useRef, type MouseEvent } from 'react';
import type { Chart as ChartJS, ChartData, ChartOptions, TooltipItem } from 'chart.js';
import { Bar, getElementAtEvent } from 'react-chartjs-2';
import type { WalletSpendingItem } from '../../../../shared/accounting/types';
import { BENTO_CARD, BENTO_HEADING, BENTO_META } from '../../../components/bento-tokens';
import { WalletsIcon } from '../../../components/Icons';
import { MoneyAmount } from '../../../components/MoneyAmount';
import { usePreferences } from '../../../preferences/preferences-context';
import { usePrivacyMask } from '../../../privacy/privacy-context';
import { PRIVACY_MASK_TEXT } from '../../../privacy/privacy-store';
import type { DrillDownKey } from '../analytics-types';
import {
  ANALYTICS_MAX_DATA_LABELS,
  createValueAxisTickFormatter,
  formatMaskedTooltipLabel,
  paisaToChartTaka,
  resolveDataLabelText,
} from './analytics-chart-utils';
import type { AnalyticsChartTheme } from './analytics-theme';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

export interface WalletSpendingChartProps {
  walletSpending: readonly WalletSpendingItem[];
  selectedKey: DrillDownKey | null;
  theme: AnalyticsChartTheme;
  onDrillDown: (key: DrillDownKey) => void;
}

export function WalletSpendingChart({
  walletSpending,
  selectedKey,
  theme,
  onDrillDown,
}: WalletSpendingChartProps) {
  const chartRef = useRef<ChartJS<'bar'> | undefined>(undefined);
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { formatOptions } = usePreferences();
  const reducedMotion = usePrefersReducedMotion();

  const dataLabels = useMemo(
    () => walletSpending.map((w) => resolveDataLabelText(w.amountPaisa, isMasked, formatOptions)),
    [walletSpending, isMasked, formatOptions],
  );

  const data = useMemo<ChartData<'bar'>>(
    () => ({
      labels: walletSpending.map((w) => w.name),
      datasets: [
        {
          label: 'On-Budget Spend',
          data: walletSpending.map((w) => paisaToChartTaka(w.amountPaisa)),
          backgroundColor: walletSpending.map((w, idx) => {
            if (selectedKey?.kind === 'wallet' && selectedKey.walletId === w.walletId) {
              return theme.accent;
            }
            return theme.categoryPalette[idx % theme.categoryPalette.length] ?? theme.blue;
          }),
          borderRadius: 6,
          maxBarThickness: 28,
        },
      ],
    }),
    [walletSpending, selectedKey, theme],
  );

  const showDataLabels = walletSpending.length <= ANALYTICS_MAX_DATA_LABELS;

  const options = useMemo<ChartOptions<'bar'>>(
    () => ({
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      animation: reducedMotion ? false : { duration: 180 },
      layout: {
        padding: {
          right: showDataLabels ? 64 : 12,
        },
      },
      plugins: {
        legend: { display: false },
        fpMaskedDataLabels: {
          enabled: showDataLabels,
          isMasked,
          labels: dataLabels,
          textColor: theme.textPrimary,
          axis: 'y',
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
              const wallet = walletSpending[item.dataIndex];
              if (wallet === undefined) {
                return isMasked ? PRIVACY_MASK_TEXT : '';
              }
              const pct = Number.isInteger(wallet.percentOfExpense)
                ? String(wallet.percentOfExpense)
                : wallet.percentOfExpense.toFixed(1);
              return formatMaskedTooltipLabel(
                wallet.name,
                wallet.amountPaisa,
                isMasked,
                formatOptions,
                `(${pct}%)`,
              );
            },
          },
        },
      },
      scales: {
        x: {
          beginAtZero: true,
          grid: { color: theme.gridLine },
          ticks: {
            color: theme.textMuted,
            font: { family: theme.fontFamily, size: 10 },
            maxTicksLimit: 5,
            callback: createValueAxisTickFormatter(isMasked, formatOptions),
          },
        },
        y: {
          grid: { display: false },
          ticks: {
            color: theme.textPrimary,
            font: { family: theme.fontFamily, size: 12 },
          },
        },
      },
    }),
    [walletSpending, dataLabels, showDataLabels, isMasked, formatOptions, theme, reducedMotion],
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
    const wallet = walletSpending[first.index];
    if (wallet !== undefined && wallet.transactionIds.length > 0) {
      onDrillDown({ kind: 'wallet', walletId: wallet.walletId });
    }
  };

  return (
    <article className={`${BENTO_CARD} flex flex-col gap-4`}>
      <div className="min-w-0">
        <h2 className={BENTO_HEADING}>Wallet-Wise Spending</h2>
        <p className={BENTO_META}>On-Budget expenses grouped by source wallet (receipt-level).</p>
      </div>

      {walletSpending.length === 0 ? (
        <div className="flex h-[240px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 text-center">
          <WalletsIcon className="h-6 w-6 text-[var(--text-muted)]" />
          <p className="text-xs text-[var(--text-muted)]">No wallet spending recorded yet.</p>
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
                  ? 'Wallet-wise horizontal bar chart, amounts hidden'
                  : `Wallet-wise spending across ${String(walletSpending.length)} wallets`
              }
            />
          </div>

          <ul className="flex flex-wrap gap-1.5 border-t border-[var(--border-subtle)] pt-3">
            {walletSpending.map((wallet) => {
              const isSelected =
                selectedKey?.kind === 'wallet' && selectedKey.walletId === wallet.walletId;
              const pct = Number.isInteger(wallet.percentOfExpense)
                ? String(wallet.percentOfExpense)
                : wallet.percentOfExpense.toFixed(1);
              return (
                <li key={wallet.walletId}>
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      onDrillDown({ kind: 'wallet', walletId: wallet.walletId });
                    }}
                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs tabular-nums transition-colors ${
                      isSelected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                        : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    <span className="max-w-[120px] truncate font-medium">{wallet.name}</span>
                    <MoneyAmount paisa={wallet.amountPaisa} className="font-semibold" />
                    {!isMasked ? (
                      <span className="text-[11px] text-[var(--text-muted)]">({pct}%)</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </article>
  );
}

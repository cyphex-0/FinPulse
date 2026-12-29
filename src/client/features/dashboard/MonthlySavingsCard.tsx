import { memo } from 'react';
import {
  BENTO_CARD,
  BENTO_DIVIDER_TOP,
  BENTO_HEADING,
  BENTO_META,
  BENTO_METRIC_CARD,
  BENTO_SUBTLE_STRIP,
} from '../../components/bento-tokens';
import { ChevronRightIcon, FlameIcon, PiggyBankIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { usePrivacyMask } from '../../privacy/privacy-context';
import type { HomePulseSavingsViewModel } from './dashboard-view-model';

export interface MonthlySavingsCardProps {
  monthLabel: string;
  savings: HomePulseSavingsViewModel;
  showAllTimeSavings: boolean;
  onOpenSavingsCenter: () => void;
}

function formatRateLabel(ratePercent: number, totalIncomePaisa: number): string {
  if (totalIncomePaisa <= 0) {
    return '0% of income';
  }
  const rounded = Math.round(ratePercent * 10) / 10;
  return `${String(rounded)}% of income`;
}

export const MonthlySavingsCard = memo(function MonthlySavingsCard({
  monthLabel,
  savings,
  showAllTimeSavings,
  onOpenSavingsCenter,
}: MonthlySavingsCardProps) {
  const {
    state: { isMasked },
  } = usePrivacyMask();

  const netTone =
    !isMasked && savings.netSavingsPaisa < 0
      ? 'text-[var(--status-rose-fg)]'
      : !isMasked && savings.netSavingsPaisa > 0
        ? 'text-[var(--status-emerald-fg)]'
        : 'text-[var(--text-primary)]';

  const targetBarPercent =
    savings.savingsUsagePercent !== null
      ? Math.min(100, Math.max(0, savings.savingsUsagePercent))
      : 0;

  return (
    <section
      aria-labelledby="pulse-savings-title"
      className={`${BENTO_CARD} flex h-full flex-col justify-between gap-4`}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PiggyBankIcon className="h-4 w-4 shrink-0 text-[var(--status-emerald-fg)]" />
            <h2 id="pulse-savings-title" className={BENTO_HEADING}>
              This Month’s Savings · {monthLabel}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {savings.metSavingsTargetStreak > 0 ? (
              <span
                title="Consecutive closed months meeting savings target (unset months skipped)"
                className="inline-flex items-center gap-1 rounded-full border border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-slate-fg)] tabular-nums"
              >
                <FlameIcon className="h-3 w-3 shrink-0" />
                <span>{String(savings.metSavingsTargetStreak)}m</span>
              </span>
            ) : null}
            <button
              type="button"
              onClick={onOpenSavingsCenter}
              className="inline-flex items-center gap-0.5 text-xs font-medium text-[var(--accent)] hover:underline"
            >
              <span>Savings Center</span>
              <ChevronRightIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <MoneyAmount
            paisa={savings.netSavingsPaisa}
            as="div"
            className={`${BENTO_METRIC_CARD} ${netTone}`}
          />
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
              isMasked
                ? 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)]'
                : savings.netSavingsPaisa < 0
                  ? 'border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]'
                  : 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
            }`}
          >
            {isMasked
              ? '**** of income'
              : formatRateLabel(savings.savingsRatePercent, savings.totalIncomePaisa)}
          </span>
        </div>

        <dl className="grid grid-cols-2 gap-3 text-xs">
          <div className={BENTO_SUBTLE_STRIP}>
            <dt className={BENTO_META}>Saved</dt>
            <dd className="mt-0.5">
              <MoneyAmount
                paisa={savings.savedThisMonthPaisa}
                className="text-sm font-semibold text-[var(--status-emerald-fg)]"
              />
            </dd>
          </div>
          <div className={BENTO_SUBTLE_STRIP}>
            <dt className={BENTO_META}>Withdrawn</dt>
            <dd className="mt-0.5">
              <MoneyAmount
                paisa={savings.withdrawnThisMonthPaisa}
                className="text-sm font-semibold text-[var(--text-primary)]"
              />
            </dd>
          </div>
        </dl>

        {savings.savingsTargetPaisa !== null ? (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
              <span className="text-[var(--text-secondary)]">
                Target: <MoneyAmount paisa={savings.savingsTargetPaisa} className="font-semibold" />
              </span>
              <span className="font-semibold text-[var(--status-emerald-fg)] tabular-nums">
                {isMasked ? '****' : `${String(Math.round(savings.savingsUsagePercent ?? 0))}%`}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-panel)]">
              <div
                className="h-full rounded-full bg-[var(--status-emerald-fg)] transition-[width] duration-200"
                style={{ width: `${String(isMasked ? 0 : targetBarPercent)}%` }}
              />
            </div>
          </div>
        ) : (
          <p className={BENTO_META}>No monthly savings target set for {monthLabel}.</p>
        )}
      </div>

      {showAllTimeSavings ? (
        <div className={`${BENTO_DIVIDER_TOP} flex flex-wrap items-center justify-between gap-2`}>
          <div className="min-w-0">
            <p className={BENTO_META}>All-Time Total Wealth</p>
            <MoneyAmount
              paisa={savings.totalWealthSavingsPaisa}
              as="div"
              className="text-sm font-semibold text-[var(--text-primary)]"
            />
          </div>
          <div className="text-right">
            <p className={BENTO_META}>Liquid Savings</p>
            <MoneyAmount
              paisa={savings.liquidSavingsBalancePaisa}
              as="div"
              className="text-sm font-semibold text-[var(--status-emerald-fg)]"
            />
          </div>
        </div>
      ) : null}
    </section>
  );
});

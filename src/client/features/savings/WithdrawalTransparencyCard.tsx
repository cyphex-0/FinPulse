import { memo } from 'react';
import { addPaisa } from '../../../shared/money';
import {
  BENTO_CARD,
  BENTO_DIVIDER_TOP,
  BENTO_HEADING,
  BENTO_META,
  BENTO_SUBTLE_STRIP,
} from '../../components/bento-tokens';
import { ArrowLeftRightIcon, FlameIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { usePrivacyMask } from '../../privacy/privacy-context';
import type { SavingsTransparencyViewModel } from './savings-service';

export interface WithdrawalTransparencyCardProps {
  monthLabel: string;
  transparency: SavingsTransparencyViewModel;
  canTransfer: boolean;
  onTransfer: () => void;
  onOpenGoals?: () => void;
}

function formatRate(ratePercent: number, totalIncomePaisa: number): string {
  if (totalIncomePaisa <= 0) {
    return '0%';
  }
  const rounded = Math.round(ratePercent * 10) / 10;
  return `${String(rounded)}%`;
}

export const WithdrawalTransparencyCard = memo(function WithdrawalTransparencyCard({
  monthLabel,
  transparency,
  canTransfer,
  onTransfer,
  onOpenGoals,
}: WithdrawalTransparencyCardProps) {
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { savings } = transparency;

  const offBudgetChargesTotal = addPaisa(
    savings.offBudgetChargesFromLiquidSavingsPaisa,
    savings.offBudgetChargesFromInvestmentsPaisa,
  );
  const payableRepaymentsTotal = addPaisa(
    savings.payableRepaymentsFromLiquidSavingsPaisa,
    savings.payableRepaymentsFromInvestmentsPaisa,
  );
  const includedDirectRepaymentsTotal = addPaisa(
    savings.includedDirectRepaymentsToLiquidSavingsPaisa,
    savings.includedDirectRepaymentsToInvestmentsPaisa,
  );

  const targetBarPercent =
    transparency.savingsUsagePercent !== null
      ? Math.min(100, Math.max(0, transparency.savingsUsagePercent))
      : 0;

  const netTone =
    !isMasked && savings.netSavingsPaisa < 0
      ? 'text-[var(--status-rose-fg)]'
      : !isMasked && savings.netSavingsPaisa > 0
        ? 'text-[var(--status-emerald-fg)]'
        : 'text-[var(--text-primary)]';

  return (
    <section
      aria-labelledby="withdrawal-transparency-title"
      className={`${BENTO_CARD} flex h-full flex-col justify-between gap-4`}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 id="withdrawal-transparency-title" className={BENTO_HEADING}>
              Withdrawal Transparency · {monthLabel}
            </h2>
            <p className={`mt-0.5 ${BENTO_META}`}>
              Savings Rate:{' '}
              <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                {isMasked
                  ? '****'
                  : formatRate(savings.savingsRatePercent, transparency.totalIncomePaisa)}
              </span>{' '}
              of Total Income (
              <MoneyAmount paisa={transparency.totalIncomePaisa} className="font-medium" />)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {transparency.metSavingsTargetStreak > 0 ? (
              <span
                title="Consecutive closed months meeting savings target (unset months skipped)"
                className="inline-flex items-center gap-1 rounded-full border border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-slate-fg)] tabular-nums"
              >
                <FlameIcon className="h-3 w-3 shrink-0" />
                <span>Streak: {String(transparency.metSavingsTargetStreak)}m</span>
              </span>
            ) : null}
            <button
              type="button"
              disabled={!canTransfer}
              onClick={onTransfer}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
            >
              <ArrowLeftRightIcon className="h-3.5 w-3.5" />
              <span>Transfer</span>
            </button>
          </div>
        </div>

        {/* 3-Column Saved / Withdrawn / Net Summary with Liquid vs Investment sub-lines */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className={BENTO_SUBTLE_STRIP}>
            <p className={BENTO_META}>Saved</p>
            <MoneyAmount
              paisa={savings.savedThisMonthPaisa}
              as="div"
              className="mt-0.5 text-lg font-semibold text-[var(--status-emerald-fg)]"
            />
            <dl className="mt-2 space-y-0.5 border-t border-[var(--border-subtle)] pt-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-muted)]">Liquid</dt>
                <dd>
                  <MoneyAmount
                    paisa={savings.savedIntoLiquidSavingsPaisa}
                    className="font-medium text-[var(--text-secondary)]"
                  />
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-muted)]">Investments</dt>
                <dd>
                  <MoneyAmount
                    paisa={savings.savedIntoInvestmentsPaisa}
                    className="font-medium text-[var(--text-secondary)]"
                  />
                </dd>
              </div>
            </dl>
          </div>

          <div className={BENTO_SUBTLE_STRIP}>
            <p className={BENTO_META}>Withdrawn</p>
            <MoneyAmount
              paisa={savings.withdrawnThisMonthPaisa}
              as="div"
              className="mt-0.5 text-lg font-semibold text-[var(--text-primary)]"
            />
            <dl className="mt-2 space-y-0.5 border-t border-[var(--border-subtle)] pt-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-muted)]">Liquid</dt>
                <dd>
                  <MoneyAmount
                    paisa={savings.withdrawnFromLiquidSavingsPaisa}
                    className="font-medium text-[var(--text-secondary)]"
                  />
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-muted)]">Investments</dt>
                <dd>
                  <MoneyAmount
                    paisa={savings.withdrawnFromInvestmentsPaisa}
                    className="font-medium text-[var(--text-secondary)]"
                  />
                </dd>
              </div>
            </dl>
          </div>

          <div className={BENTO_SUBTLE_STRIP}>
            <p className={BENTO_META}>Net Savings</p>
            <MoneyAmount
              paisa={savings.netSavingsPaisa}
              as="div"
              className={`mt-0.5 text-lg font-semibold ${netTone}`}
            />
            <p className="mt-2 border-t border-[var(--border-subtle)] pt-1.5 text-[11px] text-[var(--text-muted)]">
              Saved − Withdrawn
            </p>
          </div>
        </div>

        {/* Conditional Transparency Footnotes */}
        {transparency.offBudgetIncomePaisa > 0 ||
        savings.internalWealthTransfersPaisa > 0 ||
        includedDirectRepaymentsTotal > 0 ||
        savings.excludedDirectRepaymentsToOffBudgetPaisa > 0 ||
        payableRepaymentsTotal > 0 ||
        offBudgetChargesTotal > 0 ? (
          <ul className="space-y-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
            {transparency.offBudgetIncomePaisa > 0 ? (
              <li>
                • Includes{' '}
                <MoneyAmount paisa={transparency.offBudgetIncomePaisa} className="font-medium" />{' '}
                direct Off-Budget income (counted in Saved &amp; Total Income).
              </li>
            ) : null}
            {includedDirectRepaymentsTotal > 0 ? (
              <li>
                • Includes{' '}
                <MoneyAmount paisa={includedDirectRepaymentsTotal} className="font-medium" /> direct
                loan repayments into Savings/Investments (Settings toggle ON).
              </li>
            ) : null}
            {savings.excludedDirectRepaymentsToOffBudgetPaisa > 0 ? (
              <li>
                • Excludes{' '}
                <MoneyAmount
                  paisa={savings.excludedDirectRepaymentsToOffBudgetPaisa}
                  className="font-medium"
                />{' '}
                direct loan repayments into Savings/Investments (still updates Total Wealth).
              </li>
            ) : null}
            {payableRepaymentsTotal > 0 ? (
              <li>
                • Withdrawn includes{' '}
                <MoneyAmount paisa={payableRepaymentsTotal} className="font-medium" /> payable
                repayments paid directly from Off-Budget wallets.
              </li>
            ) : null}
            {offBudgetChargesTotal > 0 ? (
              <li>
                • Withdrawn includes{' '}
                <MoneyAmount paisa={offBudgetChargesTotal} className="font-medium" /> Off-Budget
                transfer fees/charges (excluded from On-Budget Expense).
              </li>
            ) : null}
            {savings.internalWealthTransfersPaisa > 0 ? (
              <li>
                • Internal Savings ↔ Investments moves:{' '}
                <MoneyAmount paisa={savings.internalWealthTransfersPaisa} className="font-medium" />{' '}
                (neutral to Net Savings &amp; Total Wealth).
              </li>
            ) : null}
          </ul>
        ) : null}
      </div>

      {/* Savings Target Bar */}
      <div className={BENTO_DIVIDER_TOP}>
        {transparency.savingsTargetPaisa !== null ? (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
              <span className="text-[var(--text-secondary)]">
                Target:{' '}
                <MoneyAmount paisa={transparency.savingsTargetPaisa} className="font-semibold" />
              </span>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-[var(--status-emerald-fg)] tabular-nums">
                  {isMasked
                    ? '****'
                    : `${String(Math.round(transparency.savingsUsagePercent ?? 0))}%`}
                </span>
                {onOpenGoals !== undefined ? (
                  <button
                    type="button"
                    onClick={onOpenGoals}
                    className="font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    Edit
                  </button>
                ) : null}
              </div>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-panel)]">
              <div
                className="h-full rounded-full bg-[var(--status-emerald-fg)] transition-[width] duration-200"
                style={{ width: `${String(isMasked ? 0 : targetBarPercent)}%` }}
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>No savings target set for {monthLabel}.</span>
            {onOpenGoals !== undefined ? (
              <button
                type="button"
                onClick={onOpenGoals}
                className="font-semibold text-[var(--accent)] hover:underline"
              >
                Set Target
              </button>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
});

import { BENTO_CARD, BENTO_META, BENTO_METRIC_CARD } from '../../components/bento-tokens';
import { TrendingDownIcon, TrendingUpIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { usePrivacyMask } from '../../privacy/privacy-context';
import { PRIVACY_MASK_TEXT } from '../../privacy/privacy-store';
import { formatMomBadgeCopy } from './analytics-adapter';
import type { AnalyticsKpiStripData } from './analytics-types';

export interface AnalyticsKpiStripProps {
  kpis: AnalyticsKpiStripData;
}

/**
 * 5-card Monthly KPI Strip reconciled 1:1 with Formula 1, Formula 5, and History Ledger.
 * Strict Privacy Mask: suppresses raw figures, signs, color sign hints, and savings/MoM %.
 */
export function AnalyticsKpiStrip({ kpis }: AnalyticsKpiStripProps) {
  const {
    state: { isMasked },
  } = usePrivacyMask();

  const momBadge = formatMomBadgeCopy(kpis.momComparison);
  const formattedRate = Number.isInteger(kpis.savingsRatePercent)
    ? `${String(kpis.savingsRatePercent)}%`
    : `${kpis.savingsRatePercent.toFixed(1)}%`;

  const netSavingsTone = isMasked
    ? 'text-[var(--text-primary)]'
    : kpis.netSavingsPaisa > 0
      ? 'text-[var(--status-emerald-fg)]'
      : kpis.netSavingsPaisa < 0
        ? 'text-[var(--status-rose-fg)]'
        : 'text-[var(--text-primary)]';

  const closingTone = isMasked
    ? 'text-[var(--text-primary)]'
    : kpis.closingOnBudgetBalancePaisa < 0
      ? 'text-[var(--status-rose-fg)]'
      : 'text-[var(--text-primary)]';

  return (
    <div
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
      aria-label="Monthly key metrics"
    >
      <div className={`${BENTO_CARD} flex flex-col justify-between gap-2 p-4`}>
        <div>
          <h2 className="text-xs font-medium text-[var(--text-muted)]">Opening Rollover</h2>
          <MoneyAmount
            paisa={kpis.openingRolloverPaisa}
            as="div"
            className={`mt-1.5 ${BENTO_METRIC_CARD} text-[var(--text-primary)]`}
          />
        </div>
        {kpis.introducedOpeningBalancePaisa > 0 ? (
          <p className={BENTO_META}>
            + <MoneyAmount paisa={kpis.introducedOpeningBalancePaisa} className="font-medium" /> new
            wallet opening
          </p>
        ) : (
          <p className={BENTO_META}>Carried forward into month</p>
        )}
      </div>

      <div className={`${BENTO_CARD} flex flex-col justify-between gap-2 p-4`}>
        <div>
          <h2 className="text-xs font-medium text-[var(--text-muted)]">Total Income</h2>
          <MoneyAmount
            paisa={kpis.totalIncomePaisa}
            as="div"
            className={`mt-1.5 ${BENTO_METRIC_CARD} ${
              isMasked ? 'text-[var(--text-primary)]' : 'text-[var(--status-emerald-fg)]'
            }`}
          />
        </div>
        {kpis.offBudgetIncomePaisa > 0 ? (
          <p className={BENTO_META}>
            + <MoneyAmount paisa={kpis.offBudgetIncomePaisa} className="font-medium" /> direct to
            Savings/Inv
          </p>
        ) : (
          <p className={BENTO_META}>On-Budget + Off-Budget</p>
        )}
      </div>

      <div className={`${BENTO_CARD} flex flex-col justify-between gap-2 p-4`}>
        <div>
          <h2 className="text-xs font-medium text-[var(--text-muted)]">On-Budget Expense</h2>
          <MoneyAmount
            paisa={kpis.onBudgetExpensePaisa}
            as="div"
            className={`mt-1.5 ${BENTO_METRIC_CARD} text-[var(--text-primary)]`}
          />
        </div>
        {momBadge !== null ? (
          <p
            className={`inline-flex w-fit items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${
              isMasked
                ? 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-muted)]'
                : momBadge.tone === 'emerald'
                  ? 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
                  : momBadge.tone === 'rose'
                    ? 'border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)]'
            }`}
          >
            {!isMasked && momBadge.direction === 'down' ? (
              <TrendingDownIcon className="h-3 w-3 shrink-0" />
            ) : !isMasked && momBadge.direction === 'up' ? (
              <TrendingUpIcon className="h-3 w-3 shrink-0" />
            ) : null}
            <span>{isMasked ? `MoM: ${PRIVACY_MASK_TEXT}` : momBadge.text}</span>
          </p>
        ) : (
          <p className={BENTO_META}>Spendable wallets only</p>
        )}
      </div>

      <div className={`${BENTO_CARD} flex flex-col justify-between gap-2 p-4`}>
        <div>
          <h2 className="text-xs font-medium text-[var(--text-muted)]">Net Savings</h2>
          <MoneyAmount
            paisa={kpis.netSavingsPaisa}
            as="div"
            className={`mt-1.5 ${BENTO_METRIC_CARD} ${netSavingsTone}`}
          />
        </div>
        <p className={`${BENTO_META} tabular-nums`}>
          Savings rate:{' '}
          <span className="font-semibold text-[var(--text-secondary)]">
            {isMasked ? PRIVACY_MASK_TEXT : formattedRate}
          </span>
        </p>
      </div>

      <div className={`${BENTO_CARD} flex flex-col justify-between gap-2 p-4`}>
        <div>
          <h2 className="text-xs font-medium text-[var(--text-muted)]">Closing Balance</h2>
          <MoneyAmount
            paisa={kpis.closingOnBudgetBalancePaisa}
            as="div"
            className={`mt-1.5 ${BENTO_METRIC_CARD} ${closingTone}`}
          />
        </div>
        <p className={BENTO_META}>Month-end On-Budget total</p>
      </div>
    </div>
  );
}

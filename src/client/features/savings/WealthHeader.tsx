import { memo } from 'react';
import type { SavingsConservationCheck } from '../../../shared/accounting/types';
import {
  BENTO_CARD,
  BENTO_META,
  BENTO_METRIC_CARD,
  BENTO_WEALTH_GRID,
} from '../../components/bento-tokens';
import {
  AlertTriangleIcon,
  PiggyBankIcon,
  ShieldIcon,
  TrendingUpIcon,
} from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import type { SavingsWealthHeaderViewModel } from './savings-service';

export interface WealthHeaderProps {
  wealth: SavingsWealthHeaderViewModel;
  conservation: SavingsConservationCheck;
}

/**
 * 3-part Wealth Header enforcing clean A6 separation:
 * Liquid Savings (anchors Sinking Funds & Runway), Investments, and Total Wealth.
 */
export const WealthHeader = memo(function WealthHeader({
  wealth,
  conservation,
}: WealthHeaderProps) {
  const hasDrift = conservation.reconciliationDriftPaisa !== 0;

  return (
    <div className="space-y-3">
      <div className={BENTO_WEALTH_GRID}>
        <section
          aria-labelledby="wealth-liquid-title"
          className={`${BENTO_CARD} space-y-2 border-[var(--status-emerald-border)]`}
        >
          <div className="flex items-center gap-2">
            <PiggyBankIcon className="h-4 w-4 shrink-0 text-[var(--status-emerald-fg)]" />
            <h2
              id="wealth-liquid-title"
              className="text-xs font-semibold text-[var(--status-emerald-fg)]"
            >
              Liquid Savings
            </h2>
          </div>
          <MoneyAmount
            paisa={wealth.liquidSavingsBalancePaisa}
            as="div"
            className={`${BENTO_METRIC_CARD} text-[var(--text-primary)]`}
          />
          <p className={BENTO_META}>Emergency cash &amp; Sinking Funds pool</p>
        </section>

        <section aria-labelledby="wealth-investments-title" className={`${BENTO_CARD} space-y-2`}>
          <div className="flex items-center gap-2">
            <TrendingUpIcon className="h-4 w-4 shrink-0 text-[var(--status-slate-fg)]" />
            <h2
              id="wealth-investments-title"
              className="text-xs font-semibold text-[var(--text-secondary)]"
            >
              Investments
            </h2>
          </div>
          <MoneyAmount
            paisa={wealth.investmentsBalancePaisa}
            as="div"
            className={`${BENTO_METRIC_CARD} text-[var(--text-primary)]`}
          />
          <p className={BENTO_META}>Mutual funds, DPS, FDR &amp; stocks</p>
        </section>

        <section aria-labelledby="wealth-total-title" className={`${BENTO_CARD} space-y-2`}>
          <div className="flex items-center gap-2">
            <ShieldIcon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <h2
              id="wealth-total-title"
              className="text-xs font-semibold text-[var(--text-secondary)]"
            >
              Total Wealth
            </h2>
          </div>
          <MoneyAmount
            paisa={wealth.totalWealthSavingsPaisa}
            as="div"
            className={`${BENTO_METRIC_CARD} text-[var(--text-primary)]`}
          />
          <p className={BENTO_META}>Liquid Savings + Investments (zero drift)</p>
        </section>
      </div>

      {hasDrift ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-4 py-3 text-xs text-[var(--status-amber-fg)]"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Wealth conservation check reported a delta of{' '}
            <MoneyAmount paisa={conservation.reconciliationDriftPaisa} className="font-semibold" />.
            Review recent Off-Budget balance adjustments.
          </p>
        </div>
      ) : null}
    </div>
  );
});

import { memo } from 'react';
import type { EmergencyRunwaySummary } from '../../../shared/accounting/types';
import {
  BENTO_CARD,
  BENTO_DIVIDER_TOP,
  BENTO_HEADING,
  BENTO_META,
  BENTO_METRIC_CARD,
  BENTO_SUBTLE_STRIP,
} from '../../components/bento-tokens';
import { ShieldIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { formatMonthLabel } from '../../month/month-state';
import { usePrivacyMask } from '../../privacy/privacy-context';
import { PRIVACY_MASK_TEXT } from '../../privacy/privacy-store';
import { formatRunwayMonths } from './savings-service';

export interface EmergencyRunwayCardProps {
  runway: EmergencyRunwaySummary;
}

export const EmergencyRunwayCard = memo(function EmergencyRunwayCard({
  runway,
}: EmergencyRunwayCardProps) {
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const hasInvestments = runway.totalWealthSavingsPaisa > runway.liquidSavingsBalancePaisa;
  const sampleCount = runway.sampleMonths.length;
  const windowLabel =
    sampleCount === 0
      ? null
      : sampleCount === 1
        ? formatMonthLabel(runway.sampleMonths[0] ?? runway.monthKey)
        : `${formatMonthLabel(runway.sampleMonths[0] ?? runway.monthKey)} – ${formatMonthLabel(runway.sampleMonths[sampleCount - 1] ?? runway.monthKey)}`;

  return (
    <section
      aria-labelledby="emergency-runway-title"
      className={`${BENTO_CARD} flex h-full flex-col justify-between gap-4`}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <ShieldIcon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <h2 id="emergency-runway-title" className={BENTO_HEADING}>
            Emergency Fund Runway
          </h2>
        </div>

        <div>
          <div className={`${BENTO_METRIC_CARD} text-[var(--text-primary)] tabular-nums`}>
            {isMasked ? PRIVACY_MASK_TEXT : formatRunwayMonths(runway.runwayMonths)}
          </div>
          <p className={`mt-1 ${BENTO_META}`}>
            Calculated strictly against Liquid Savings (excludes illiquid investments).
          </p>
        </div>

        <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className={BENTO_SUBTLE_STRIP}>
            <dt className={BENTO_META}>Liquid Savings</dt>
            <dd className="mt-0.5">
              <MoneyAmount
                paisa={runway.liquidSavingsBalancePaisa}
                className="text-sm font-semibold text-[var(--status-emerald-fg)]"
              />
            </dd>
          </div>
          <div className={BENTO_SUBTLE_STRIP}>
            <dt className={BENTO_META}>Avg Monthly Essential</dt>
            <dd className="mt-0.5">
              {runway.avgMonthlyEssentialExpensePaisa !== null ? (
                <MoneyAmount
                  paisa={runway.avgMonthlyEssentialExpensePaisa}
                  className="text-sm font-semibold text-[var(--text-primary)]"
                />
              ) : (
                <span className="text-sm font-semibold text-[var(--text-muted)]">—</span>
              )}
            </dd>
          </div>
        </dl>
      </div>

      <div className={`${BENTO_DIVIDER_TOP} space-y-1.5 text-xs text-[var(--text-muted)]`}>
        {sampleCount === 0 ? (
          <p>
            Complete at least 1 calendar month with{' '}
            <strong className="font-medium">Essential</strong> expenses to compute your runway
            automatically.
          </p>
        ) : (
          <p>
            Averaged across last {String(sampleCount)} completed month
            {sampleCount === 1 ? '' : 's'} with Essential spending ({windowLabel}).
          </p>
        )}

        {!isMasked && hasInvestments && runway.totalWealthRunwayMonths !== null ? (
          <p className="text-[11px]">
            Including Investments (Total Wealth):{' '}
            <span className="font-semibold text-[var(--text-secondary)] tabular-nums">
              {formatRunwayMonths(runway.totalWealthRunwayMonths)}
            </span>
          </p>
        ) : null}
      </div>
    </section>
  );
});

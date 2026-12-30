import { useMemo, useState } from 'react';
import type { OverspendBadgeDescriptor } from '../../../shared/accounting/types';
import { AlertTriangleIcon, CheckCircleIcon, FlameIcon, TargetIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { useAccountingSnapshot } from '../../hooks/useFinPulseData';
import { useMonth } from '../../month/month-context';
import { formatMonthLabel } from '../../month/month-state';
import { usePreferences } from '../../preferences/preferences-context';
import { usePrivacyMask } from '../../privacy/privacy-context';
import { PRIVACY_MASK_TEXT } from '../../privacy/privacy-store';
import { computeGoalAlertsViewModel } from './goals-service';
import { NeutralizationModal } from './NeutralizationModal';

/**
 * Privacy-Mask-pure overspend badge renderer (zero baked currency strings!).
 */
export function OverspendStatusBadge({ badge }: { badge: OverspendBadgeDescriptor }) {
  if (badge.status === 'none' || badge.status === 'on_track' || badge.overspentAmountPaisa <= 0) {
    return null;
  }

  const toneClass =
    badge.status === 'neutralized'
      ? 'border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] text-[var(--status-slate-fg)]'
      : badge.status === 'partial'
        ? 'border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] text-[var(--status-amber-fg)]'
        : badge.status === 'pending_review'
          ? 'border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]'
          : 'border-[var(--border-strong)] bg-[var(--surface-panel)] text-[var(--text-secondary)]';

  return (
    <span
      className={`inline-flex flex-wrap items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${toneClass}`}
    >
      <span>Overspent</span>
      <MoneyAmount paisa={badge.overspentAmountPaisa} />
      <span>•</span>
      {badge.status === 'neutralized' ? (
        <span>
          Neutralized
          {badge.neutralizedInMonth !== null
            ? ` in ${formatMonthLabel(badge.neutralizedInMonth)}`
            : ''}
        </span>
      ) : badge.status === 'partial' ? (
        <>
          <MoneyAmount paisa={badge.neutralizedAmountPaisa} />
          <span>
            neutralized
            {badge.neutralizedInMonth !== null
              ? ` in ${formatMonthLabel(badge.neutralizedInMonth)}`
              : ''}
          </span>
        </>
      ) : badge.status === 'unadjusted' ? (
        <span>Unadjusted</span>
      ) : badge.status === 'pending_review' ? (
        <span>Pending Review</span>
      ) : (
        <span>Expired (no next-month limit)</span>
      )}
    </span>
  );
}

export interface GoalAlertCardProps {
  onManageGoals?: () => void;
  className?: string;
}

/**
 * Exported Dashboard-ready Goal / Burn-Rate Alert Card for Phase 9's Home bento.
 * Displays tiered alerts (<80% Emerald, 80-100% Amber + Safe Daily Spend, >100% Red Alert),
 * Neutralization badge & trigger, Savings Target progress, and dual Budget Streak badges.
 */
export function GoalAlertCard({ onManageGoals, className = '' }: GoalAlertCardProps) {
  const {
    state: { monthKey, monthLabel },
  } = useMonth();
  const { todayLocalDate } = usePreferences();
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { data: snapshot } = useAccountingSnapshot();
  const [modalOpen, setModalOpen] = useState(false);

  const vm = useMemo(
    () => computeGoalAlertsViewModel(snapshot, monthKey, todayLocalDate),
    [snapshot, monthKey, todayLocalDate],
  );

  const { currentLimit, prevLimit, streaks } = vm;
  const effectiveLimitPaisa = currentLimit.effectiveLimitPaisa;
  const savingsTargetPaisa = currentLimit.savingsTargetPaisa;
  const barPercent =
    currentLimit.limitUsagePercent !== null
      ? Math.min(100, Math.max(0, currentLimit.limitUsagePercent))
      : currentLimit.alertTier === 'overspent'
        ? 100
        : 0;

  const progressColor =
    currentLimit.alertTier === 'overspent'
      ? 'bg-[var(--status-rose-fg)]'
      : currentLimit.alertTier === 'warning'
        ? 'bg-[var(--status-amber-fg)]'
        : 'bg-[var(--status-emerald-fg)]';

  const savingsPct =
    vm.savingsUsagePercent !== null ? Math.min(100, Math.max(0, vm.savingsUsagePercent)) : 0;

  return (
    <>
      <section
        aria-labelledby="goal-alert-card-title"
        className={`space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5 ${className}`.trim()}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TargetIcon className="h-4 w-4 text-[var(--accent)]" />
            <h2
              id="goal-alert-card-title"
              className="text-sm font-semibold text-[var(--text-primary)]"
            >
              Monthly Goals &amp; Limit · {monthLabel}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span
              title="Consecutive closed months within spending limit (unset months skipped)"
              className="inline-flex items-center gap-1 rounded-full border border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-emerald-fg)] tabular-nums"
            >
              <FlameIcon className="h-3 w-3 shrink-0" />
              <span>Limit: {String(streaks.withinSpendingLimitStreak)}m</span>
            </span>
            <span
              title="Consecutive closed months meeting savings target (unset months skipped)"
              className="inline-flex items-center gap-1 rounded-full border border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-slate-fg)] tabular-nums"
            >
              <FlameIcon className="h-3 w-3 shrink-0" />
              <span>Savings: {String(streaks.metSavingsTargetStreak)}m</span>
            </span>
            {onManageGoals !== undefined ? (
              <button
                type="button"
                onClick={onManageGoals}
                className="ml-1 text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
              >
                Edit
              </button>
            ) : null}
          </div>
        </div>

        {/* Tiered Alert Banner (full border + semantic tint + leading icon; zero left-stripe bar) */}
        {currentLimit.alertTier === 'overspent' ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3.5 py-2.5 text-xs text-[var(--status-rose-fg)]"
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertTriangleIcon className="h-4 w-4 shrink-0" />
              <p className="font-semibold">
                Red Alert: Overspent by <MoneyAmount paisa={currentLimit.rawOverspendPaisa} />
              </p>
            </div>
            <OverspendStatusBadge badge={currentLimit.overspendBadge} />
          </div>
        ) : currentLimit.alertTier === 'warning' ? (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-3.5 py-2.5 text-xs text-[var(--status-amber-fg)]"
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertTriangleIcon className="h-4 w-4 shrink-0" />
              <p className="font-semibold">
                Early Warning (
                {isMasked
                  ? PRIVACY_MASK_TEXT
                  : `${String(Math.round(currentLimit.limitUsagePercent ?? 0))}%`}{' '}
                used)
              </p>
            </div>
            {currentLimit.safeDailySpendPaisa !== null ? (
              <span className="tabular-nums">
                Safe Daily Spend:{' '}
                <MoneyAmount paisa={currentLimit.safeDailySpendPaisa} className="font-semibold" />
              </span>
            ) : null}
          </div>
        ) : currentLimit.alertTier === 'on_track' ? (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] px-3.5 py-2.5 text-xs text-[var(--status-emerald-fg)]"
          >
            <div className="flex min-w-0 items-center gap-2">
              <CheckCircleIcon className="h-4 w-4 shrink-0" />
              <p className="font-semibold">On Track</p>
            </div>
            {currentLimit.safeDailySpendPaisa !== null ? (
              <span className="tabular-nums">
                Safe Daily Spend:{' '}
                <MoneyAmount paisa={currentLimit.safeDailySpendPaisa} className="font-semibold" />
              </span>
            ) : null}
          </div>
        ) : null}

        {effectiveLimitPaisa !== null ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
              <span className="text-[var(--text-secondary)]">
                Spent{' '}
                <MoneyAmount
                  paisa={currentLimit.onBudgetExpensePaisa}
                  className="font-semibold text-[var(--text-primary)]"
                />{' '}
                of{' '}
                <MoneyAmount
                  paisa={effectiveLimitPaisa}
                  className="font-semibold text-[var(--text-primary)]"
                />
              </span>
              {currentLimit.limitUsagePercent !== null ? (
                <span className="font-semibold text-[var(--text-secondary)] tabular-nums">
                  {isMasked
                    ? PRIVACY_MASK_TEXT
                    : `${String(Math.round(currentLimit.limitUsagePercent))}%`}
                </span>
              ) : null}
            </div>
            <div
              role="progressbar"
              aria-label="Spending limit usage"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={isMasked ? undefined : Math.round(barPercent)}
              className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-panel)]"
            >
              <div
                className={`h-full rounded-full transition-[width] duration-200 ${progressColor}`}
                style={{ width: `${String(isMasked ? 0 : barPercent)}%` }}
              />
            </div>
            {currentLimit.carriedOverspendFromPrevPaisa > 0 ? (
              <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                Base limit <MoneyAmount paisa={currentLimit.baseSpendingLimitPaisa ?? 0} /> minus{' '}
                <MoneyAmount paisa={currentLimit.carriedOverspendFromPrevPaisa} /> carried from{' '}
                {formatMonthLabel(vm.prevMonthKey)}.
                {currentLimit.absorbedOverflowPaisa > 0 ? (
                  <>
                    {' '}
                    Extra <MoneyAmount paisa={currentLimit.absorbedOverflowPaisa} /> absorbed (no
                    double-spill).
                  </>
                ) : null}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-xs text-[var(--text-muted)]">
            <span>No spending limit set for {monthLabel}.</span>
            {onManageGoals !== undefined ? (
              <button
                type="button"
                onClick={onManageGoals}
                className="font-semibold text-[var(--accent)] hover:underline"
              >
                Set Monthly Goals
              </button>
            ) : null}
          </div>
        )}

        {savingsTargetPaisa !== null ? (
          <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
              <span className="text-[var(--text-secondary)]">
                Net Savings:{' '}
                <MoneyAmount
                  paisa={vm.netSavingsPaisa}
                  className="font-semibold text-[var(--text-primary)]"
                />{' '}
                / <MoneyAmount paisa={savingsTargetPaisa} />
              </span>
              <span className="font-semibold text-[var(--status-emerald-fg)] tabular-nums">
                {isMasked ? PRIVACY_MASK_TEXT : `${String(savingsPct)}%`}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Savings target progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={isMasked ? undefined : Math.round(savingsPct)}
              className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-panel)]"
            >
              <div
                className="h-full rounded-full bg-[var(--status-emerald-fg)] transition-[width] duration-200"
                style={{ width: `${String(isMasked ? 0 : savingsPct)}%` }}
              />
            </div>
          </div>
        ) : null}

        {prevLimit.rawOverspendPaisa > 0 && vm.canEditNeutralization ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 text-xs">
            <OverspendStatusBadge badge={prevLimit.overspendBadge} />
            <button
              type="button"
              onClick={() => {
                setModalOpen(true);
              }}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 py-1 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
            >
              {vm.needsNeutralization ? 'Resolve Neutralization' : 'Change Neutralization'}
            </button>
          </div>
        ) : prevLimit.rawOverspendPaisa > 0 ? (
          <div className="border-t border-[var(--border-subtle)] pt-3">
            <OverspendStatusBadge badge={prevLimit.overspendBadge} />
          </div>
        ) : null}
      </section>

      <NeutralizationModal
        open={modalOpen}
        monthKey={monthKey}
        prevMonthKey={vm.prevMonthKey}
        currentLimit={currentLimit}
        prevLimit={prevLimit}
        onClose={() => {
          setModalOpen(false);
        }}
      />
    </>
  );
}

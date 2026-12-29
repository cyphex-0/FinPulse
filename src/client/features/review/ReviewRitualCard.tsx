import { useMemo } from 'react';
import type { MonthKey } from '../../../shared/calendar';
import { CheckCheckIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { useAccountingSnapshot } from '../../hooks/useFinPulseData';
import { useMonth } from '../../month/month-context';
import { usePreferences } from '../../preferences/preferences-context';
import { useReviewRitual } from './review-context';
import { buildReviewRitualState } from './review-service';

function ReviewRitualCardBody({
  monthKey,
  monthLabel,
  onStart,
  onDismiss,
}: {
  monthKey: MonthKey;
  monthLabel: string;
  onStart: () => void;
  onDismiss: () => void;
}) {
  const { todayLocalDate } = usePreferences();
  const { data: snapshot } = useAccountingSnapshot();

  const state = useMemo(
    () => buildReviewRitualState(snapshot, monthKey, todayLocalDate),
    [snapshot, monthKey, todayLocalDate],
  );

  const unpaidCount = state.unpaidPriorBills.length + state.pendingPriorTuitions.length;

  return (
    <section
      aria-labelledby="review-ritual-card-title"
      className="rounded-xl border border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-elevated)] text-[var(--status-slate-fg)]">
            <CheckCheckIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2
              id="review-ritual-card-title"
              className="text-sm font-semibold text-[var(--text-primary)]"
            >
              {monthLabel} Review Ritual
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              Rollover: <MoneyAmount paisa={state.totalRolloverPaisa} className="font-semibold" />
              {state.needsNeutralization ? ' · Prior-month Red Alert ready to review' : ''}
              {unpaidCount > 0
                ? ` · ${String(unpaidCount)} unpaid prior-month item${unpaidCount === 1 ? '' : 's'}`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onDismiss}
            className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            Dismiss
          </button>
          <button
            type="button"
            onClick={onStart}
            className="h-8 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            Start Review
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * Exported Dashboard-ready dismissible Month-Start Review Ritual card for Phase 9.
 * Avoids running full timeline calculations when hidden.
 */
export function ReviewRitualCard() {
  const {
    state: { monthKey, monthLabel },
  } = useMonth();
  const {
    state: { shouldShowCard },
    actions: { openReview, dismissCard },
  } = useReviewRitual();

  if (!shouldShowCard) {
    return null;
  }

  return (
    <ReviewRitualCardBody
      monthKey={monthKey}
      monthLabel={monthLabel}
      onStart={() => {
        openReview(monthKey);
      }}
      onDismiss={() => {
        void dismissCard(monthKey);
      }}
    />
  );
}

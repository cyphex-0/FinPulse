import { useMemo, useState } from 'react';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { CheckCheckIcon } from '../../components/Icons';
import { useAccountingSnapshot, useMonthlyGoal } from '../../hooks/useFinPulseData';
import { useMonth } from '../../month/month-context';
import { formatMonthLabel } from '../../month/month-state';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useReviewRitual } from '../review/review-context';
import { GoalAlertCard } from './GoalAlertCard';
import { computeGoalAlertsViewModel, upsertMonthlyGoal } from './goals-service';
import { NeutralizationModal } from './NeutralizationModal';

function GoalsEditorForm({
  monthKey,
  monthLabel,
  initialBaseLimit,
  initialSavingsTarget,
  onSavedLimitWithPriorOverspend,
}: {
  monthKey: string;
  monthLabel: string;
  initialBaseLimit: string;
  initialSavingsTarget: string;
  onSavedLimitWithPriorOverspend: () => void;
}) {
  const { todayLocalDate } = usePreferences();
  const { data: snapshot } = useAccountingSnapshot();
  const [limitText, setLimitText] = useState(initialBaseLimit);
  const [targetText, setTargetText] = useState(initialSavingsTarget);
  const [busy, setBusy] = useState(false);
  const [limitError, setLimitError] = useState<string | null>(null);
  const [targetError, setTargetError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const vm = useMemo(
    () => computeGoalAlertsViewModel(snapshot, monthKey, todayLocalDate),
    [snapshot, monthKey, todayLocalDate],
  );

  const handleSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLimitError(null);
    setTargetError(null);
    setSaveError(null);
    setSavedNotice(null);

    const limitRes = parseAmountInputText(limitText, { allowEmpty: true, allowZero: true });
    const targetRes = parseAmountInputText(targetText, { allowEmpty: true, allowZero: true });
    if (limitRes.error !== null) {
      setLimitError(limitRes.error);
      document.getElementById('goals-base-limit')?.focus();
      return;
    }
    if (targetRes.error !== null) {
      setTargetError(targetRes.error);
      document.getElementById('goals-savings-target')?.focus();
      return;
    }

    setBusy(true);
    void upsertMonthlyGoal(getDefaultSyncOutbox(), getAppDb(), monthKey, {
      baseSpendingLimitPaisa: limitRes.paisa,
      savingsTargetPaisa: targetRes.paisa,
    })
      .then(() => {
        setSavedNotice(`Saved goals for ${monthLabel}.`);
        if (
          limitRes.paisa !== null &&
          vm.prevLimit.rawOverspendPaisa > 0 &&
          vm.currentLimit.neutralizationMode === 'none'
        ) {
          onSavedLimitWithPriorOverspend();
        }
      })
      .catch((err: unknown) => {
        setSaveError(err instanceof Error ? err.message : 'Unable to save monthly goals.');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1">
          <AmountInput
            id="goals-base-limit"
            name="baseSpendingLimit"
            label={`Max Spending Limit (${monthLabel})`}
            value={limitText}
            allowZero
            disabled={busy}
            placeholder="Leave blank if unset…"
            helperText="Tracks On-Budget expenses only. Leave empty to skip streak tracking this month."
            onChange={(val) => {
              setLimitText(val);
              setLimitError(null);
            }}
          />
          {limitError !== null ? (
            <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
              {limitError}
            </p>
          ) : null}
        </div>
        <div className="space-y-1">
          <AmountInput
            id="goals-savings-target"
            name="savingsTarget"
            label={`Monthly Savings Target (${monthLabel})`}
            value={targetText}
            allowZero
            disabled={busy}
            placeholder="Leave blank if unset…"
            helperText="Compared against Net Savings (Saved minus Withdrawn) each month."
            onChange={(val) => {
              setTargetText(val);
              setTargetError(null);
            }}
          />
          {targetError !== null ? (
            <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
              {targetError}
            </p>
          ) : null}
        </div>
      </div>

      {saveError !== null ? (
        <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
          {saveError}
        </p>
      ) : null}
      {savedNotice !== null ? (
        <p role="status" aria-live="polite" className="text-xs text-[var(--status-emerald-fg)]">
          {savedNotice}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="submit"
          disabled={busy}
          className="h-10 rounded-lg bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          {busy ? 'Saving…' : 'Save Monthly Goals'}
        </button>
      </div>
    </form>
  );
}

export function GoalsView() {
  const {
    state: { monthKey, monthLabel },
  } = useMonth();
  const { todayLocalDate } = usePreferences();
  const { data: goal, isLoaded } = useMonthlyGoal(monthKey);
  const { data: snapshot } = useAccountingSnapshot();
  const {
    actions: { openReview },
  } = useReviewRitual();
  const [promptOpen, setPromptOpen] = useState(false);

  const vm = useMemo(
    () => computeGoalAlertsViewModel(snapshot, monthKey, todayLocalDate),
    [snapshot, monthKey, todayLocalDate],
  );

  const initialBaseLimit =
    goal?.baseSpendingLimitPaisa !== null && goal?.baseSpendingLimitPaisa !== undefined
      ? formatPaisaForInput(goal.baseSpendingLimitPaisa)
      : '';
  const initialSavingsTarget =
    goal?.savingsTargetPaisa !== null && goal?.savingsTargetPaisa !== undefined
      ? formatPaisaForInput(goal.savingsTargetPaisa)
      : '';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">
            Monthly Goals &amp; Neutralization
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Configure spending limits, savings targets, and reversible overspend carryover for{' '}
            {monthLabel}.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            openReview(monthKey);
          }}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
        >
          <CheckCheckIcon className="h-4 w-4" />
          <span>Open Review Ritual</span>
        </button>
      </div>

      <GoalAlertCard />

      {isLoaded ? (
        <GoalsEditorForm
          key={monthKey}
          monthKey={monthKey}
          monthLabel={monthLabel}
          initialBaseLimit={initialBaseLimit}
          initialSavingsTarget={initialSavingsTarget}
          onSavedLimitWithPriorOverspend={() => {
            setPromptOpen(true);
          }}
        />
      ) : null}

      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        Budget streaks skip months with no goal set. Backdated changes in{' '}
        {formatMonthLabel(vm.prevMonthKey)} dynamically update {monthLabel}’s effective limit and
        badges.
      </p>

      <NeutralizationModal
        open={promptOpen}
        monthKey={monthKey}
        prevMonthKey={vm.prevMonthKey}
        currentLimit={vm.currentLimit}
        prevLimit={vm.prevLimit}
        onClose={() => {
          setPromptOpen(false);
        }}
      />
    </div>
  );
}

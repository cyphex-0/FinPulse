import { useId, useMemo, useRef, useState } from 'react';
import type { MonthlySpendingLimitSummary } from '../../../shared/accounting/types';
import { dividePaisaHalfUp, subPaisa, type Paisa } from '../../../shared/money';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { DrawerFrame } from '../../components/DrawerFrame';
import { MoneyAmount } from '../../components/MoneyAmount';
import { formatMonthLabel } from '../../month/month-state';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { applyNeutralizationDecision } from './goals-service';

export type NeutralizationChoiceMode = 'full' | 'partial' | 'fresh_start';

export function NeutralizationChoiceForm({
  formId,
  monthKey,
  prevMonthKey,
  currentLimit,
  prevLimit,
  onSaved,
  onBusyChange,
  showSubmitButton = true,
  submitLabel = 'Apply Choice',
}: {
  formId: string;
  monthKey: string;
  prevMonthKey: string;
  currentLimit: MonthlySpendingLimitSummary;
  prevLimit: MonthlySpendingLimitSummary;
  onSaved: () => void;
  onBusyChange?: (busy: boolean) => void;
  showSubmitButton?: boolean;
  submitLabel?: string;
}) {
  const deficitPaisa = prevLimit.rawOverspendPaisa;
  const baseLimitPaisa = currentLimit.baseSpendingLimitPaisa ?? 0;
  const prevMonthLabel = formatMonthLabel(prevMonthKey);
  const currentMonthLabel = formatMonthLabel(monthKey);
  const radioName = useId();
  const submittingRef = useRef(false);

  const initialMode: NeutralizationChoiceMode =
    currentLimit.neutralizationMode === 'partial'
      ? 'partial'
      : currentLimit.neutralizationMode === 'fresh_start'
        ? 'fresh_start'
        : 'full';

  const initialPartial =
    currentLimit.neutralizationMode === 'partial' && currentLimit.carriedOverspendFromPrevPaisa > 0
      ? formatPaisaForInput(currentLimit.carriedOverspendFromPrevPaisa)
      : formatPaisaForInput(dividePaisaHalfUp(deficitPaisa, 2));

  const [choice, setChoice] = useState<NeutralizationChoiceMode>(initialMode);
  const [partialText, setPartialText] = useState(initialPartial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedPartial = useMemo(
    () =>
      choice === 'partial'
        ? parseAmountInputText(partialText, { allowZero: true, allowNegative: false })
        : { paisa: 0, error: null, isExpression: false },
    [choice, partialText],
  );

  const fullEffectivePaisa: Paisa = Math.max(0, subPaisa(baseLimitPaisa, deficitPaisa));
  const fullOverflowPaisa: Paisa =
    deficitPaisa > baseLimitPaisa ? subPaisa(deficitPaisa, baseLimitPaisa) : 0;
  const partialCarried: Paisa =
    parsedPartial.paisa !== null ? Math.min(parsedPartial.paisa, deficitPaisa) : 0;
  const partialEffectivePaisa: Paisa = Math.max(0, subPaisa(baseLimitPaisa, partialCarried));

  const setBusyState = (next: boolean) => {
    setBusy(next);
    onBusyChange?.(next);
  };

  const handleSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) {
      return;
    }
    setError(null);

    if (choice === 'partial') {
      if (parsedPartial.error !== null || parsedPartial.paisa === null) {
        setError(parsedPartial.error ?? 'Enter a valid partial amount between 0 and the deficit.');
        return;
      }
      if (parsedPartial.paisa > deficitPaisa) {
        setError(
          'Partial neutralization amount cannot exceed the prior month’s overspend deficit.',
        );
        return;
      }
    }

    submittingRef.current = true;
    setBusyState(true);
    const decision =
      choice === 'full'
        ? ({ mode: 'full' } as const)
        : choice === 'fresh_start'
          ? ({ mode: 'fresh_start' } as const)
          : ({ mode: 'partial', manualPartialNeutralizePaisa: parsedPartial.paisa ?? 0 } as const);

    void applyNeutralizationDecision(
      getDefaultSyncOutbox(),
      getAppDb(),
      monthKey,
      decision,
      deficitPaisa,
    )
      .then(() => {
        onSaved();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to save neutralization choice.');
      })
      .finally(() => {
        submittingRef.current = false;
        setBusyState(false);
      });
  };

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-4">
      <div className="rounded-xl border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] p-3.5 text-xs leading-relaxed text-[var(--status-rose-fg)]">
        <p>
          You overspent by <MoneyAmount paisa={deficitPaisa} className="font-semibold" /> in{' '}
          {prevMonthLabel}. How should {currentMonthLabel}’s{' '}
          <MoneyAmount paisa={baseLimitPaisa} className="font-semibold" /> base spending limit
          handle it?
        </p>
      </div>

      <fieldset className="space-y-2.5" disabled={busy}>
        <legend className="sr-only">Overspend neutralization option</legend>

        {/* Option 1: Full */}
        <label
          className={`block cursor-pointer rounded-xl border p-3.5 text-left transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--focus-ring)] ${
            choice === 'full'
              ? 'border-[var(--status-slate-border)] bg-[var(--status-slate-bg)]'
              : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:bg-[var(--surface-hover)]'
          }`}
        >
          <input
            type="radio"
            name={radioName}
            value="full"
            checked={choice === 'full'}
            onChange={() => {
              setChoice('full');
              setError(null);
            }}
            className="sr-only"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-[var(--text-primary)]">
              Deduct full deficit from {currentMonthLabel}
            </span>
            <span className="rounded-md bg-[var(--surface-elevated)] px-2 py-0.5 text-xs font-semibold text-[var(--text-primary)] tabular-nums">
              Limit: <MoneyAmount paisa={fullEffectivePaisa} />
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
            Marks {prevMonthLabel} as Neutralized in {currentMonthLabel}.
            {fullOverflowPaisa > 0 ? (
              <>
                {' '}
                Effective limit floors at <MoneyAmount paisa={0} /> — the extra{' '}
                <MoneyAmount paisa={fullOverflowPaisa} /> will not double-spill into next month.
              </>
            ) : null}
          </p>
        </label>

        {/* Option 2: Partial */}
        <div
          className={`rounded-xl border p-3.5 transition-colors has-[input[type=radio]:focus-visible]:ring-2 has-[input[type=radio]:focus-visible]:ring-[var(--focus-ring)] ${
            choice === 'partial'
              ? 'border-[var(--status-amber-border)] bg-[var(--status-amber-bg)]/70'
              : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:bg-[var(--surface-hover)]'
          }`}
        >
          <label className="block cursor-pointer text-left">
            <input
              type="radio"
              name={radioName}
              value="partial"
              checked={choice === 'partial'}
              onChange={() => {
                setChoice('partial');
                setError(null);
              }}
              className="sr-only"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                Partial neutralize
              </span>
              <span className="rounded-md bg-[var(--surface-elevated)] px-2 py-0.5 text-xs font-semibold text-[var(--text-primary)] tabular-nums">
                Limit: <MoneyAmount paisa={partialEffectivePaisa} />
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
              Absorb part of the overspend so {currentMonthLabel} stays realistic.
            </p>
          </label>

          {choice === 'partial' ? (
            <div className="mt-3">
              <AmountInput
                id={`${formId}-partial`}
                name="partialAmount"
                label="Amount to absorb from prior overspend"
                value={partialText}
                allowZero
                disabled={busy}
                onChange={(val) => {
                  setPartialText(val);
                  setError(null);
                }}
                helperText="Enter an amount from 0 up to the full deficit."
              />
            </div>
          ) : null}
        </div>

        {/* Option 3: Fresh Start */}
        <label
          className={`block cursor-pointer rounded-xl border p-3.5 text-left transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--focus-ring)] ${
            choice === 'fresh_start'
              ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
              : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:bg-[var(--surface-hover)]'
          }`}
        >
          <input
            type="radio"
            name={radioName}
            value="fresh_start"
            checked={choice === 'fresh_start'}
            onChange={() => {
              setChoice('fresh_start');
              setError(null);
            }}
            className="sr-only"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-[var(--text-primary)]">Fresh Start</span>
            <span className="rounded-md bg-[var(--surface-elevated)] px-2 py-0.5 text-xs font-semibold text-[var(--text-primary)] tabular-nums">
              Limit: <MoneyAmount paisa={baseLimitPaisa} />
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
            Keep the full base limit. {prevMonthLabel} displays as Unadjusted.
          </p>
        </label>
      </fieldset>

      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        You can change this choice anytime in Monthly Goals. Backdated edits to {prevMonthLabel}{' '}
        recalculate dynamically.
      </p>

      {error !== null ? (
        <p role="alert" aria-live="polite" className="text-xs text-[var(--status-rose-fg)]">
          {error}
        </p>
      ) : null}

      {showSubmitButton ? (
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Applying…' : submitLabel}
          </button>
        </div>
      ) : null}
    </form>
  );
}

export function NeutralizationModal({
  open,
  monthKey,
  prevMonthKey,
  currentLimit,
  prevLimit,
  onClose,
}: {
  open: boolean;
  monthKey: string;
  prevMonthKey: string;
  currentLimit: MonthlySpendingLimitSummary;
  prevLimit: MonthlySpendingLimitSummary;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);

  if (!open) {
    return null;
  }
  const formId = 'neutralization-modal-form';

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="Prior-Month Overspend Neutralization"
      description="Decide how last month’s deficit affects this month’s effective limit."
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
          >
            Decide Later
          </button>
          <button
            type="submit"
            form={formId}
            disabled={busy}
            className="h-10 rounded-lg bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Applying…' : 'Apply Neutralization'}
          </button>
        </div>
      }
    >
      <NeutralizationChoiceForm
        key={`${monthKey}:${currentLimit.neutralizationMode}:${String(currentLimit.carriedOverspendFromPrevPaisa)}`}
        formId={formId}
        monthKey={monthKey}
        prevMonthKey={prevMonthKey}
        currentLimit={currentLimit}
        prevLimit={prevLimit}
        showSubmitButton={false}
        onBusyChange={setBusy}
        onSaved={onClose}
      />
    </DrawerFrame>
  );
}

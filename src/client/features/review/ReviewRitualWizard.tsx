import { useEffect, useMemo, useRef, useState } from 'react';
import type { MonthKey } from '../../../shared/calendar';
import type { AccountingSnapshot } from '../../../shared/accounting/types';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { formatLocalDateDisplay } from '../../components/date-format';
import { DrawerFrame } from '../../components/DrawerFrame';
import { CheckCircleIcon, ChevronLeftIcon, ChevronRightIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { useAccountingSnapshot } from '../../hooks/useFinPulseData';
import { formatMonthLabel } from '../../month/month-state';
import { usePreferences } from '../../preferences/preferences-context';
import { usePrivacyMask } from '../../privacy/privacy-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { NeutralizationChoiceForm } from '../goals/NeutralizationModal';
import { useIncomeDrawer } from '../income/income-context';
import { useRecurring } from '../recurring/recurring-context';
import { skipOccurrenceCycle } from '../recurring/recurring-service';
import { softDeleteTransferWithFeeCascade } from '../transfers/transfer-service';
import { useTransferDrawer } from '../transfers/transfer-context';
import { useUndoToast } from '../transactions/undo-toast-context';
import {
  buildReviewRitualState,
  completeReviewRitualForMonth,
  sweepLeftoverToSavings,
} from './review-service';

type ReviewStep = 1 | 2 | 3;

const STEP_LABELS: Record<ReviewStep, string> = {
  1: 'Rollover & Sweep',
  2: 'Neutralization',
  3: 'Unpaid Items',
};

export function ReviewRitualWizard({
  monthKey,
  onOpenGoals,
  onClose,
}: {
  monthKey: MonthKey;
  onOpenGoals?: () => void;
  onClose: () => void;
}) {
  const { data: snapshot, isLoaded } = useAccountingSnapshot();
  if (!isLoaded) {
    return (
      <DrawerFrame
        open
        onClose={onClose}
        title={`${formatMonthLabel(monthKey)} Review Ritual`}
        description="Loading review data…"
        size="lg"
      >
        <p className="text-sm text-[var(--text-muted)]">Loading balances and pending items…</p>
      </DrawerFrame>
    );
  }
  return (
    <ReviewRitualWizardBody
      monthKey={monthKey}
      snapshot={snapshot}
      {...(onOpenGoals !== undefined ? { onOpenGoals } : {})}
      onClose={onClose}
    />
  );
}

function ReviewRitualWizardBody({
  monthKey,
  snapshot,
  onOpenGoals,
  onClose,
}: {
  monthKey: MonthKey;
  snapshot: AccountingSnapshot;
  onOpenGoals?: () => void;
  onClose: () => void;
}) {
  const { todayLocalDate } = usePreferences();
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { showUndoToast } = useUndoToast();
  const { openNewTransfer } = useTransferDrawer();
  const {
    actions: { openMarkBillPaid },
  } = useRecurring();
  const {
    actions: { openMarkTuitionPaid },
  } = useIncomeDrawer();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const state = useMemo(
    () => buildReviewRitualState(snapshot, monthKey, todayLocalDate),
    [snapshot, monthKey, todayLocalDate],
  );

  const [step, setStep] = useState<ReviewStep>(1);
  const [sourceWalletId, setSourceWalletId] = useState(
    () =>
      state.leftoverOnBudgetWallets.find((w) => w.balancePaisa > 0)?.walletId ??
      state.leftoverOnBudgetWallets[0]?.walletId ??
      '',
  );
  const [targetWalletId, setTargetWalletId] = useState(
    () => state.savingsDestinationWallets[0]?.id ?? '',
  );
  const [sweepAmountText, setSweepAmountText] = useState(() => {
    const initialWallet = state.leftoverOnBudgetWallets.find((w) => w.balancePaisa > 0);
    return initialWallet !== undefined ? formatPaisaForInput(initialWallet.balancePaisa) : '';
  });
  const [sweepDate, setSweepDate] = useState(state.defaultSweepDate);
  const [busy, setBusy] = useState(false);
  const [skipBusyId, setSkipBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sweepDone, setSweepDone] = useState(false);

  const prevLabel = formatMonthLabel(state.prevMonthKey);
  const currentLabel = formatMonthLabel(monthKey);

  const handleSweep = () => {
    setError(null);
    const parsed = parseAmountInputText(sweepAmountText, { allowZero: false });
    if (parsed.error !== null || parsed.paisa === null) {
      setError(parsed.error ?? 'Enter a valid sweep amount greater than 0.');
      return;
    }
    if (sourceWalletId.length === 0 || targetWalletId.length === 0) {
      setError('Select both source and savings destination wallets.');
      return;
    }
    setBusy(true);
    void sweepLeftoverToSavings(getDefaultSyncOutbox(), getAppDb(), {
      sourceWalletId,
      targetWalletId,
      amountPaisa: parsed.paisa,
      date: sweepDate,
      note: `${prevLabel} leftover sweep`,
    })
      .then((res) => {
        setSweepDone(true);
        showUndoToast({
          message: `Swept leftover to savings`,
          onUndo: async () => {
            await softDeleteTransferWithFeeCascade(
              getDefaultSyncOutbox(),
              getAppDb(),
              res.transfer.id,
            );
            if (mountedRef.current) {
              setSweepDone(false);
            }
          },
        });
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to sweep leftover balance.');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const handleFinish = () => {
    setBusy(true);
    setError(null);
    void completeReviewRitualForMonth(getDefaultSyncOutbox(), getAppDb(), monthKey)
      .then(() => {
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to complete review ritual.');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title={`${currentLabel} Review Ritual`}
      description={`Step ${String(step)} of 3 — ${STEP_LABELS[step]}`}
      size="lg"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {step > 1 ? (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStep((prev) => (prev === 3 ? 2 : 1));
                }}
                className="inline-flex h-10 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                <ChevronLeftIcon className="h-4 w-4" />
                <span>Back</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                Close
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {step < 3 ? (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStep((prev) => (prev === 1 ? 2 : 3));
                }}
                className="inline-flex h-10 items-center gap-1 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                <span>Next</span>
                <ChevronRightIcon className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={handleFinish}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <CheckCircleIcon className="h-4 w-4" />
                <span>{busy ? 'Finishing…' : 'Complete Review'}</span>
              </button>
            )}
          </div>
        </div>
      }
    >
      {/* 3-Step progress indicator (sequence carries genuine meaning) */}
      <ol className="mb-5 grid grid-cols-3 gap-2" aria-label="Review steps">
        {([1, 2, 3] as const).map((n) => {
          const active = step === n;
          const completed = step > n;
          return (
            <li key={n}>
              <button
                type="button"
                onClick={() => {
                  setStep(n);
                  setError(null);
                }}
                aria-current={active ? 'step' : undefined}
                className={`w-full rounded-lg border px-2 py-2 text-center text-xs font-semibold transition-colors ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                    : completed
                      ? 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {String(n)}. {STEP_LABELS[n]}
              </button>
            </li>
          );
        })}
      </ol>

      {step === 1 ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                Total Rollover Entering {currentLabel}
              </span>
              <MoneyAmount
                paisa={state.totalRolloverPaisa}
                className="text-lg font-semibold text-[var(--text-primary)]"
              />
            </div>
            <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
              {state.leftoverOnBudgetWallets.map((wb) => (
                <li
                  key={wb.walletId}
                  className="flex items-center justify-between gap-2 py-2 text-sm"
                >
                  <span className="min-w-0 truncate text-[var(--text-primary)]">
                    {wb.name}
                    {wb.isArchived ? (
                      <span className="ml-1.5 text-[11px] text-[var(--text-muted)]">
                        (Archived)
                      </span>
                    ) : null}
                  </span>
                  <MoneyAmount
                    paisa={wb.balancePaisa}
                    className={`shrink-0 font-semibold ${!isMasked && wb.balancePaisa < 0 ? 'text-[var(--status-rose-fg)]' : 'text-[var(--text-primary)]'}`}
                  />
                </li>
              ))}
            </ul>
          </div>

          {state.savingsDestinationWallets.length > 0 &&
          state.leftoverOnBudgetWallets.length > 0 ? (
            <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Optional: Sweep Leftover to Savings
              </h3>
              <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                Transfer date defaults to {todayLocalDate} so sweeping does not alter closed{' '}
                {prevLabel} totals.
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="review-sweep-source"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    From Wallet (On-Budget)
                  </label>
                  <select
                    id="review-sweep-source"
                    name="sweepSourceWallet"
                    value={sourceWalletId}
                    onChange={(event) => {
                      const nextId = event.target.value;
                      setSourceWalletId(nextId);
                      const picked = state.leftoverOnBudgetWallets.find(
                        (w) => w.walletId === nextId,
                      );
                      if (picked !== undefined && picked.balancePaisa > 0) {
                        setSweepAmountText(formatPaisaForInput(picked.balancePaisa));
                      }
                    }}
                    className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
                  >
                    {state.leftoverOnBudgetWallets.map((w) => (
                      <option key={w.walletId} value={w.walletId}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="review-sweep-target"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    To Savings / Investment
                  </label>
                  <select
                    id="review-sweep-target"
                    name="sweepTargetWallet"
                    value={targetWalletId}
                    onChange={(event) => {
                      setTargetWalletId(event.target.value);
                    }}
                    className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
                  >
                    {state.savingsDestinationWallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <AmountInput
                  id="review-sweep-amount"
                  name="sweepAmount"
                  label="Sweep Amount"
                  value={sweepAmountText}
                  allowZero={false}
                  disabled={busy}
                  onChange={setSweepAmountText}
                />
                <div className="space-y-1.5">
                  <label
                    htmlFor="review-sweep-date"
                    className="block text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Transfer Date
                  </label>
                  <input
                    id="review-sweep-date"
                    name="sweepDate"
                    type="date"
                    disabled={busy}
                    value={sweepDate}
                    onChange={(event) => {
                      setSweepDate(event.target.value);
                    }}
                    className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    openNewTransfer({ sourceWalletId, targetWalletId });
                  }}
                  className="text-xs font-medium text-[var(--text-muted)] underline hover:text-[var(--text-primary)]"
                >
                  Transfer with fee…
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSweep}
                  className="h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {busy
                    ? 'Sweeping…'
                    : sweepDone
                      ? 'Sweep Another Amount'
                      : 'Sweep Leftover to Savings'}
                </button>
              </div>
              {sweepDone ? (
                <p
                  role="status"
                  aria-live="polite"
                  className="text-xs text-[var(--status-emerald-fg)]"
                >
                  Leftover swept to savings on {sweepDate}.
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">
              Add an Off-Budget Savings or Investment wallet to sweep leftover balances here.
            </p>
          )}
        </div>
      ) : step === 2 ? (
        <div>
          {state.prevLimit.rawOverspendPaisa > 0 && state.canEditNeutralization ? (
            <NeutralizationChoiceForm
              key={`${monthKey}:rev:${state.currentLimit.neutralizationMode}`}
              formId="review-neutralize-form"
              monthKey={monthKey}
              prevMonthKey={state.prevMonthKey}
              currentLimit={state.currentLimit}
              prevLimit={state.prevLimit}
              submitLabel="Save Neutralization Choice"
              onSaved={() => {
                setStep(3);
              }}
            />
          ) : state.prevLimit.rawOverspendPaisa > 0 ? (
            <div className="space-y-2.5 rounded-xl border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] p-4 text-xs leading-relaxed text-[var(--status-amber-fg)]">
              <p>
                {prevLabel} ended overspent by{' '}
                <MoneyAmount paisa={state.prevLimit.rawOverspendPaisa} className="font-semibold" />,
                but {currentLabel} has no Max Spending Limit set yet. Set one in Monthly Goals if
                you want to neutralize it.
              </p>
              {onOpenGoals !== undefined ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenGoals();
                  }}
                  className="h-8 rounded-lg border border-[var(--status-amber-border)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                >
                  Open Monthly Goals
                </button>
              ) : null}
            </div>
          ) : (
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] p-4 text-sm text-[var(--status-emerald-fg)]">
              <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <p>No overspend to neutralize from {prevLabel}. You are ready for the next step.</p>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Unpaid {prevLabel} Fixed Bills ({state.unpaidPriorBills.length})
            </h3>
            {state.unpaidPriorBills.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                All prior-month fixed bills are settled or skipped.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3.5">
                {state.unpaidPriorBills.map((bill) => (
                  <li
                    key={bill.occurrenceId}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                        {bill.title}
                      </p>
                      <p className="text-xs text-[var(--text-muted)] tabular-nums">
                        Scheduled {formatLocalDateDisplay(bill.scheduledDate)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <MoneyAmount
                        paisa={bill.amountPaisa}
                        className="mr-1 text-xs font-semibold"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const defaultWalletId =
                            snapshot.recurringRules.find((r) => r.id === bill.ruleId)
                              ?.defaultWalletId ?? null;
                          openMarkBillPaid({
                            ruleId: bill.ruleId,
                            cycleKey: bill.cycleKey,
                            scheduledDate: bill.scheduledDate,
                            estimatedAmountPaisa: bill.amountPaisa,
                            defaultWalletId,
                            title: bill.title,
                          });
                        }}
                        className="h-8 rounded-lg bg-[var(--accent)] px-2.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                      >
                        Mark Paid
                      </button>
                      <button
                        type="button"
                        disabled={skipBusyId === bill.occurrenceId}
                        onClick={() => {
                          setError(null);
                          setSkipBusyId(bill.occurrenceId);
                          void skipOccurrenceCycle(getDefaultSyncOutbox(), getAppDb(), {
                            ruleId: bill.ruleId,
                            cycleKey: bill.cycleKey,
                            scheduledDate: bill.scheduledDate,
                          })
                            .catch((err: unknown) => {
                              setError(err instanceof Error ? err.message : 'Unable to skip bill.');
                            })
                            .finally(() => {
                              if (mountedRef.current) {
                                setSkipBusyId(null);
                              }
                            });
                        }}
                        className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                      >
                        {skipBusyId === bill.occurrenceId ? 'Skipping…' : 'Skip'}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Pending {prevLabel} Student Tuitions ({state.pendingPriorTuitions.length})
            </h3>
            {state.pendingPriorTuitions.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                All prior-month student tuitions are marked paid.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3.5">
                {state.pendingPriorTuitions.map((student) => (
                  <li
                    key={student.studentId}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                        {student.name}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {student.status} · Expected {formatLocalDateDisplay(student.expectedDate)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <MoneyAmount
                        paisa={student.remainingPaisa}
                        className="text-xs font-semibold"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          openMarkTuitionPaid(student.studentId, state.prevMonthKey);
                        }}
                        className="h-8 rounded-lg border border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] px-2.5 text-xs font-semibold text-[var(--status-emerald-fg)] hover:brightness-95"
                      >
                        {student.status === 'PARTIAL' ? 'Add Payment' : 'Mark Paid'}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {error !== null ? (
        <p role="alert" className="mt-4 text-xs text-[var(--status-rose-fg)]">
          {error}
        </p>
      ) : null}
    </DrawerFrame>
  );
}

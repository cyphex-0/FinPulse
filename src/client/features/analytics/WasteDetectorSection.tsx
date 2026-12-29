import { useState } from 'react';
import { tryParseTakaToPaisa } from '../../../shared/money';
import type { AppPreferences } from '../../../shared/schema';
import { formatPaisaForInput } from '../../components/amount-utils';
import {
  BENTO_CARD,
  BENTO_HEADING,
  BENTO_META,
  BENTO_PULSE_GRID,
  BENTO_STACK,
  BENTO_SUBTLE_STRIP,
} from '../../components/bento-tokens';
import { AlertTriangleIcon, CheckCircleIcon, PencilIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { formatMonthLabel } from '../../month/month-state';
import { usePreferences } from '../../preferences/preferences-context';
import { usePrivacyMask } from '../../privacy/privacy-context';
import { PRIVACY_MASK_TEXT } from '../../privacy/privacy-store';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { updateMicroLeakagePreferences } from './analytics-adapter';
import type { AnalyticsViewModel, DrillDownKey } from './analytics-types';

export interface WasteDetectorSectionProps {
  vm: AnalyticsViewModel;
  categoryNameById: ReadonlyMap<string, string>;
  selectedKey: DrillDownKey | null;
  onDrillDown: (key: DrillDownKey) => void;
  onEditExpense: (transactionId: string) => void;
}

/**
 * Money Waste & Leakage Detector (Module 13):
 * - Essential vs. Want split (line-item level)
 * - Configurable Micro-Leakage (default `want_only <= ৳50`, persisted to `appPreferences`)
 * - 2+ consecutive months sub-category overspend callout (honoring single-month reallocations)
 * - Receipt-level Top 5 Biggest Expenses
 */
export function WasteDetectorSection({
  vm,
  categoryNameById,
  selectedKey,
  onDrillDown,
  onEditExpense,
}: WasteDetectorSectionProps) {
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { formatOptions } = usePreferences();

  const { essentialVsWant, microLeakage, consecutiveOverspendCallouts, top5Expenses } = vm;

  // Draft stays null until user edits so synced updates reflect immediately without useEffect.
  const [draftThresholdText, setDraftThresholdText] = useState<string | null>(null);
  const [thresholdError, setThresholdError] = useState<string | null>(null);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const displayedThresholdText =
    draftThresholdText ?? formatPaisaForInput(microLeakage.thresholdPaisa);

  const handleToggleMode = (nextMode: AppPreferences['microLeakageMode']) => {
    if (nextMode === microLeakage.mode || savingPrefs) {
      return;
    }
    setThresholdError(null);
    setSavingPrefs(true);
    void updateMicroLeakagePreferences(getDefaultSyncOutbox(), getAppDb(), {
      microLeakageMode: nextMode,
    })
      .catch((err: unknown) => {
        setThresholdError(err instanceof Error ? err.message : 'Unable to save leakage mode.');
      })
      .finally(() => {
        setSavingPrefs(false);
      });
  };

  const handleApplyThreshold = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = displayedThresholdText.trim();
    const parsed = tryParseTakaToPaisa(trimmed);
    if (!parsed.ok || parsed.paisa < 0) {
      setThresholdError('Enter a valid non-negative Taka amount.');
      return;
    }
    setThresholdError(null);
    setSavingPrefs(true);
    void updateMicroLeakagePreferences(getDefaultSyncOutbox(), getAppDb(), {
      microLeakageThresholdPaisa: parsed.paisa,
    })
      .then(() => {
        setDraftThresholdText(null);
      })
      .catch((err: unknown) => {
        setThresholdError(err instanceof Error ? err.message : 'Unable to save threshold.');
      })
      .finally(() => {
        setSavingPrefs(false);
      });
  };

  const essPctText = Number.isInteger(essentialVsWant.essentialPercent)
    ? `${String(essentialVsWant.essentialPercent)}%`
    : `${essentialVsWant.essentialPercent.toFixed(1)}%`;
  const wantPctText = Number.isInteger(essentialVsWant.wantPercent)
    ? `${String(essentialVsWant.wantPercent)}%`
    : `${essentialVsWant.wantPercent.toFixed(1)}%`;

  const symbol = formatOptions.symbol ?? '৳';

  return (
    <section aria-labelledby="waste-detector-heading" className={BENTO_STACK}>
      <div>
        <h2
          id="waste-detector-heading"
          className="text-lg font-semibold tracking-tight text-[var(--text-primary)]"
        >
          Money Waste &amp; Leakage Detector
        </h2>
        <p className={BENTO_META}>
          Spots discretionary leaks, recurring cap overspends, and top receipt outlays.
        </p>
      </div>

      <div className={BENTO_PULSE_GRID}>
        {/* Essential vs. Want Split */}
        <article className={`${BENTO_CARD} flex flex-col gap-4`}>
          <div>
            <h3 className={BENTO_HEADING}>Essential vs. Want Split</h3>
            <p className={BENTO_META}>Evaluated per split line item across On-Budget expenses.</p>
          </div>

          {essentialVsWant.totalPaisa === 0 ? (
            <p className={`${BENTO_SUBTLE_STRIP} text-xs text-[var(--text-muted)]`}>
              No categorized expenses recorded in this month yet.
            </p>
          ) : (
            <>
              <div
                aria-hidden="true"
                className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--surface-panel)]"
              >
                <div
                  className="h-full bg-[var(--status-emerald-fg)] transition-[width] duration-200"
                  style={{
                    width: isMasked ? '50%' : `${String(essentialVsWant.essentialPercent)}%`,
                  }}
                />
                <div
                  className="h-full bg-[var(--status-amber-fg)] transition-[width] duration-200"
                  style={{
                    width: isMasked ? '50%' : `${String(essentialVsWant.wantPercent)}%`,
                  }}
                />
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  aria-pressed={
                    selectedKey?.kind === 'waste_bucket' && selectedKey.bucket === 'essential'
                  }
                  disabled={essentialVsWant.essentialTransactionIds.length === 0}
                  onClick={() => {
                    onDrillDown({ kind: 'waste_bucket', bucket: 'essential' });
                  }}
                  className={`flex min-h-[56px] flex-col items-start justify-center rounded-lg border px-3.5 py-2 text-left transition-colors disabled:opacity-45 ${
                    selectedKey?.kind === 'waste_bucket' && selectedKey.bucket === 'essential'
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] hover:brightness-95 dark:hover:brightness-110'
                  }`}
                >
                  <span className="text-[11px] font-semibold text-[var(--status-emerald-fg)]">
                    Essential · {isMasked ? PRIVACY_MASK_TEXT : essPctText}
                  </span>
                  <MoneyAmount
                    paisa={essentialVsWant.essentialPaisa}
                    className="mt-0.5 text-base font-semibold text-[var(--text-primary)]"
                  />
                </button>

                <button
                  type="button"
                  aria-pressed={
                    selectedKey?.kind === 'waste_bucket' && selectedKey.bucket === 'want'
                  }
                  disabled={essentialVsWant.wantTransactionIds.length === 0}
                  onClick={() => {
                    onDrillDown({ kind: 'waste_bucket', bucket: 'want' });
                  }}
                  className={`flex min-h-[56px] flex-col items-start justify-center rounded-lg border px-3.5 py-2 text-left transition-colors disabled:opacity-45 ${
                    selectedKey?.kind === 'waste_bucket' && selectedKey.bucket === 'want'
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] hover:brightness-95 dark:hover:brightness-110'
                  }`}
                >
                  <span className="text-[11px] font-semibold text-[var(--status-amber-fg)]">
                    Want · {isMasked ? PRIVACY_MASK_TEXT : wantPctText}
                  </span>
                  <MoneyAmount
                    paisa={essentialVsWant.wantPaisa}
                    className="mt-0.5 text-base font-semibold text-[var(--text-primary)]"
                  />
                </button>
              </div>
            </>
          )}
        </article>

        {/* Configurable Micro-Leakage Card */}
        <article className={`${BENTO_CARD} flex flex-col gap-4`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className={BENTO_HEADING}>Micro-Leakage</h3>
              <p className={BENTO_META}>
                Small line items &le;{' '}
                <MoneyAmount
                  paisa={microLeakage.thresholdPaisa}
                  className="font-semibold text-[var(--text-secondary)]"
                />{' '}
                ({microLeakage.mode === 'want_only' ? 'Want only' : 'All expenses'}).
              </p>
            </div>

            <div
              role="radiogroup"
              aria-label="Micro-leakage scope"
              className="inline-flex shrink-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-0.5"
            >
              {(
                [
                  { id: 'want_only', label: 'Want Only' },
                  { id: 'all', label: 'All' },
                ] as const
              ).map((opt) => {
                const active = microLeakage.mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={savingPrefs}
                    onClick={() => {
                      handleToggleMode(opt.id);
                    }}
                    className={`min-h-[32px] rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                      active
                        ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            aria-pressed={
              selectedKey?.kind === 'waste_bucket' && selectedKey.bucket === 'micro_leakage'
            }
            disabled={vm.microLeakageTxIds.length === 0}
            onClick={() => {
              onDrillDown({ kind: 'waste_bucket', bucket: 'micro_leakage' });
            }}
            className={`flex min-h-[60px] flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3 text-left transition-colors disabled:opacity-50 ${
              selectedKey?.kind === 'waste_bucket' && selectedKey.bucket === 'micro_leakage'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <div>
              <MoneyAmount
                paisa={microLeakage.totalPaisa}
                as="div"
                className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]"
              />
              <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                {String(microLeakage.lineCount)} line{' '}
                {microLeakage.lineCount === 1 ? 'item' : 'items'} across{' '}
                {String(microLeakage.receiptCount)}{' '}
                {microLeakage.receiptCount === 1 ? 'receipt' : 'receipts'}
              </p>
            </div>
            <span className="text-xs font-semibold text-[var(--accent)]">
              {vm.microLeakageTxIds.length > 0 ? 'Inspect Items' : 'No leaks'}
            </span>
          </button>

          <form onSubmit={handleApplyThreshold} className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1">
              <label
                htmlFor="micro-leakage-threshold"
                className="block text-[11px] font-medium text-[var(--text-secondary)]"
              >
                {isMasked ? 'Max Item Threshold' : `Max Item Threshold (${symbol})`}
              </label>
              <input
                id="micro-leakage-threshold"
                name="microLeakageThreshold"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                disabled={savingPrefs || isMasked}
                placeholder={isMasked ? PRIVACY_MASK_TEXT : '50…'}
                value={isMasked ? '' : displayedThresholdText}
                onChange={(event) => {
                  setDraftThresholdText(event.target.value);
                  setThresholdError(null);
                }}
                aria-invalid={thresholdError !== null ? true : undefined}
                aria-describedby={thresholdError !== null ? 'micro-leakage-error' : undefined}
                className="mt-1 h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums placeholder:text-[var(--text-muted)]/70 disabled:opacity-50"
              />
            </div>
            <button
              type="submit"
              disabled={savingPrefs || isMasked}
              className="inline-flex h-9 shrink-0 items-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
            >
              {savingPrefs ? 'Saving…' : 'Apply'}
            </button>
          </form>
          {thresholdError !== null ? (
            <p
              id="micro-leakage-error"
              role="alert"
              className="text-xs text-[var(--status-rose-fg)]"
            >
              {thresholdError}
            </p>
          ) : null}
        </article>
      </div>

      <div className={BENTO_PULSE_GRID}>
        {/* Recurring Sub-Category Overspend Callout */}
        <article className={`${BENTO_CARD} flex flex-col gap-3`}>
          <div>
            <h3 className={BENTO_HEADING}>Recurring Overspend Callouts</h3>
            <p className={BENTO_META}>
              Sub-categories over their effective cap for 2+ consecutive months (after single-month
              reallocations).
            </p>
          </div>

          {consecutiveOverspendCallouts.length === 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] px-3.5 py-3 text-xs text-[var(--status-emerald-fg)]">
              <CheckCircleIcon className="h-4 w-4 shrink-0" />
              <span>No sub-category has overspent for 2+ consecutive months.</span>
            </div>
          ) : (
            <ul className="space-y-2">
              {consecutiveOverspendCallouts.map((callout) => {
                const isSelected =
                  selectedKey?.kind === 'overspend_callout' &&
                  selectedKey.subCategoryId === callout.subCategoryId;
                return (
                  <li key={callout.subCategoryId}>
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => {
                        onDrillDown({
                          kind: 'overspend_callout',
                          subCategoryId: callout.subCategoryId,
                        });
                      }}
                      className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                        isSelected
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                          : 'border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] hover:brightness-95 dark:hover:brightness-110'
                      }`}
                    >
                      <div className="flex min-w-0 items-start gap-2">
                        <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-rose-fg)]" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                            {callout.name}
                          </p>
                          <p className="text-[11px] text-[var(--status-rose-fg)] tabular-nums">
                            {String(callout.consecutiveMonths)} consecutive months (
                            {formatMonthLabel(callout.months[0] ?? '')} –{' '}
                            {formatMonthLabel(callout.months[callout.months.length - 1] ?? '')})
                          </p>
                        </div>
                      </div>
                      <div className="text-right text-xs tabular-nums">
                        <MoneyAmount
                          paisa={callout.latestSpentPaisa}
                          className="font-semibold text-[var(--status-rose-fg)]"
                        />
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Cap <MoneyAmount paisa={callout.latestEffectiveCapPaisa} />
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </article>

        {/* Top 5 Biggest Expenses (Receipt-Level) */}
        <article className={`${BENTO_CARD} flex flex-col gap-3`}>
          <div>
            <h3 className={BENTO_HEADING}>Top 5 Biggest Expenses</h3>
            <p className={BENTO_META}>Ranked at receipt level (split bills counted once).</p>
          </div>

          {top5Expenses.length === 0 ? (
            <p className={`${BENTO_SUBTLE_STRIP} text-xs text-[var(--text-muted)]`}>
              No expenses logged in this month yet.
            </p>
          ) : (
            <ol className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)]">
              {top5Expenses.map((item, idx) => {
                const isSelected =
                  selectedKey?.kind === 'top_expense' &&
                  selectedKey.transactionId === item.transactionId;
                const catName =
                  item.subCategoryId !== null
                    ? categoryNameById.get(item.subCategoryId)
                    : undefined;
                const title =
                  item.note ?? (item.isSplit ? 'Split Receipt' : (catName ?? 'Expense'));

                return (
                  <li
                    key={item.transactionId}
                    className={`flex items-center gap-2 px-3 py-2.5 ${
                      isSelected ? 'bg-[var(--accent-soft)]' : ''
                    }`}
                  >
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => {
                        onDrillDown({
                          kind: 'top_expense',
                          transactionId: item.transactionId,
                        });
                      }}
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="w-5 shrink-0 text-xs font-semibold text-[var(--text-muted)] tabular-nums">
                          {String(idx + 1)}.
                        </span>
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                              {title}
                            </span>
                            {item.isSplit ? (
                              <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-soft-fg)]">
                                Split
                              </span>
                            ) : null}
                          </span>
                          <span className="block text-[11px] text-[var(--text-muted)] tabular-nums">
                            {item.date}
                          </span>
                        </span>
                      </span>
                      <MoneyAmount
                        paisa={item.amountPaisa}
                        className="shrink-0 text-sm font-semibold text-[var(--text-primary)]"
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onEditExpense(item.transactionId);
                      }}
                      aria-label={`Edit ${title}`}
                      title="Edit receipt"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      <PencilIcon className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </article>
      </div>
    </section>
  );
}

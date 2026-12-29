import { useMemo, useState } from 'react';
import { computeSafeToSpend } from '../../../shared/accounting/recurring-and-safe-to-spend';
import {
  CheckCircleIcon,
  PencilIcon,
  PlusIcon,
  RepeatIcon,
  RotateCcwIcon,
  SkipForwardIcon,
} from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import {
  useAccountingSnapshot,
  useCategories,
  useRecurringOccurrences,
  useRecurringRules,
  useWallets,
} from '../../hooks/useFinPulseData';
import { useMonth } from '../../month/month-context';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useRecurring } from './recurring-context';
import {
  buildMonthScheduleItems,
  setRecurringRulePaused,
  skipOccurrenceCycle,
  undoAutoDeductOccurrences,
  unskipOccurrenceCycle,
} from './recurring-service';

const FREQUENCY_LABEL = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
} as const;

export function RecurringView({ focusRuleId = null }: { focusRuleId?: string | null }) {
  const {
    state: { monthKey, monthLabel },
  } = useMonth();
  const { preferences, todayLocalDate } = usePreferences();
  const { data: snapshot } = useAccountingSnapshot();
  const { data: rules } = useRecurringRules();
  const { data: occurrences } = useRecurringOccurrences();
  const { data: wallets } = useWallets();
  const { data: categories } = useCategories();
  const {
    actions: { openNewRule, openEditRule, openMarkBillPaid, triggerMaterialize },
  } = useRecurring();

  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const walletsById = useMemo(() => new Map(wallets.map((w) => [w.id, w])), [wallets]);
  const categoriesById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const safeToSpend = useMemo(
    () => computeSafeToSpend(snapshot, monthKey, 0),
    [snapshot, monthKey],
  );

  const monthSchedule = useMemo(
    () => buildMonthScheduleItems(rules, occurrences, monthKey),
    [rules, occurrences, monthKey],
  );

  const handleRunAction = (id: string, task: () => Promise<unknown>) => {
    setActionError(null);
    setBusyId(id);
    void task()
      .catch((err: unknown) => {
        setActionError(err instanceof Error ? err.message : 'Unable to update bill cycle.');
      })
      .finally(() => {
        setBusyId(null);
      });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">
            Recurring &amp; Fixed Expenses
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Reserved in Safe to Spend for {monthLabel}:{' '}
            <MoneyAmount
              paisa={safeToSpend.unpaidReservedFixedBillsPaisa}
              className="font-semibold text-[var(--text-primary)]"
            />
          </p>
        </div>
        <button
          type="button"
          onClick={openNewRule}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
        >
          <PlusIcon className="h-4 w-4" />
          <span>Add Bill Rule</span>
        </button>
      </div>

      {actionError !== null ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
        >
          {actionError}
        </p>
      ) : null}

      {safeToSpend.overduePriorMonthBills.length > 0 ? (
        <section className="space-y-2.5 rounded-xl border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] p-4">
          <h3 className="text-sm font-semibold text-[var(--status-rose-fg)]">
            Overdue Prior-Month Bills ({safeToSpend.overduePriorMonthBills.length})
          </h3>
          <p className="text-xs text-[var(--status-rose-fg)]/90">
            These do not reduce {monthLabel}’s Safe to Spend. Mark them paid or skip them to clear
            the backlog.
          </p>
          <ul className="divide-y divide-[var(--status-rose-border)]/60">
            {safeToSpend.overduePriorMonthBills.map((bill) => (
              <li
                key={bill.occurrenceId}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                    {bill.title}
                  </p>
                  <p className="text-xs text-[var(--text-muted)] tabular-nums">
                    Scheduled {bill.scheduledDate} · Cycle {bill.cycleKey}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <MoneyAmount
                    paisa={bill.amountPaisa}
                    className="text-sm font-semibold text-[var(--text-primary)]"
                  />
                  <button
                    type="button"
                    disabled={busyId === bill.occurrenceId}
                    onClick={() => {
                      openMarkBillPaid({
                        ruleId: bill.ruleId,
                        cycleKey: bill.cycleKey,
                        scheduledDate: bill.scheduledDate,
                        estimatedAmountPaisa: bill.amountPaisa,
                        defaultWalletId:
                          rules.find((r) => r.id === bill.ruleId)?.defaultWalletId ?? null,
                        title: bill.title,
                      });
                    }}
                    className="h-8 rounded-lg bg-[var(--accent)] px-2.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    Mark Paid
                  </button>
                  <button
                    type="button"
                    disabled={busyId === bill.occurrenceId}
                    onClick={() => {
                      handleRunAction(bill.occurrenceId, () =>
                        skipOccurrenceCycle(getDefaultSyncOutbox(), getAppDb(), {
                          ruleId: bill.ruleId,
                          cycleKey: bill.cycleKey,
                          scheduledDate: bill.scheduledDate,
                        }),
                      );
                    }}
                    className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                  >
                    Skip
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">
          Schedule for {monthLabel}
        </h3>
        {monthSchedule.length === 0 ? (
          <p className="mt-2 text-xs text-[var(--text-muted)]">
            No bills scheduled in {monthLabel}. Add a recurring rule or switch months to inspect
            upcoming cycles.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
            {monthSchedule.map((row) => {
              const rowBusy = busyId === row.key;
              const isOverdue = row.status === 'pending' && row.scheduledDate < todayLocalDate;
              return (
                <li
                  key={row.key}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {row.title}
                      </span>
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          row.status === 'paid'
                            ? 'bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
                            : row.status === 'skipped'
                              ? 'bg-[var(--surface-panel)] text-[var(--text-muted)]'
                              : isOverdue
                                ? 'bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]'
                                : 'bg-[var(--status-amber-bg)] text-[var(--status-amber-fg)]'
                        }`}
                      >
                        {row.status === 'paid'
                          ? 'Paid'
                          : row.status === 'skipped'
                            ? 'Skipped'
                            : isOverdue
                              ? 'Overdue'
                              : 'Pending'}
                      </span>
                      <span className="rounded-md bg-[var(--surface-panel)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                        {row.mode === 'auto_deduct' ? 'Auto-Deduct' : 'Reserve'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)] tabular-nums">
                      Due {row.scheduledDate} · Cycle {row.cycleKey}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <MoneyAmount
                      paisa={row.amountPaisa}
                      className="text-sm font-semibold text-[var(--text-primary)]"
                    />
                    {row.status === 'pending' ? (
                      <>
                        <button
                          type="button"
                          disabled={rowBusy}
                          onClick={() => {
                            openMarkBillPaid({
                              ruleId: row.ruleId,
                              cycleKey: row.cycleKey,
                              scheduledDate: row.scheduledDate,
                              estimatedAmountPaisa: row.amountPaisa,
                              defaultWalletId: row.defaultWalletId,
                              title: row.title,
                            });
                          }}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                        >
                          <CheckCircleIcon className="h-3.5 w-3.5" />
                          <span>Mark Paid</span>
                        </button>
                        <button
                          type="button"
                          disabled={rowBusy}
                          onClick={() => {
                            handleRunAction(row.key, () =>
                              skipOccurrenceCycle(getDefaultSyncOutbox(), getAppDb(), {
                                ruleId: row.ruleId,
                                cycleKey: row.cycleKey,
                                scheduledDate: row.scheduledDate,
                              }),
                            );
                          }}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                        >
                          <SkipForwardIcon className="h-3.5 w-3.5" />
                          <span>Skip</span>
                        </button>
                      </>
                    ) : row.status === 'skipped' && row.occurrenceId !== null ? (
                      <button
                        type="button"
                        disabled={rowBusy}
                        onClick={() => {
                          const id = row.occurrenceId;
                          if (id !== null) {
                            handleRunAction(row.key, async () => {
                              await unskipOccurrenceCycle(getDefaultSyncOutbox(), getAppDb(), id);
                              if (row.mode === 'auto_deduct') {
                                await triggerMaterialize(row.ruleId);
                              }
                            });
                          }
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                      >
                        <RotateCcwIcon className="h-3.5 w-3.5" />
                        <span>Restore</span>
                      </button>
                    ) : row.status === 'paid' &&
                      row.mode === 'auto_deduct' &&
                      row.occurrenceId !== null ? (
                      <button
                        type="button"
                        disabled={rowBusy}
                        onClick={() => {
                          const id = row.occurrenceId;
                          if (id !== null) {
                            handleRunAction(row.key, () =>
                              undoAutoDeductOccurrences(getDefaultSyncOutbox(), getAppDb(), [id]),
                            );
                          }
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-2.5 text-xs font-semibold text-[var(--status-rose-fg)] hover:brightness-95 disabled:opacity-50"
                      >
                        <RotateCcwIcon className="h-3.5 w-3.5" />
                        <span>Undo &amp; Skip</span>
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            All Bill Rules ({rules.length})
          </h3>
          <span className="text-xs text-[var(--text-muted)]">
            Lead reminder window: {String(preferences?.upcomingBillReminderDays ?? 3)} days
          </span>
        </div>

        {rules.length === 0 ? (
          <div className="mt-4 flex flex-col items-start gap-2 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] p-4">
            <RepeatIcon className="h-5 w-5 text-[var(--accent)]" />
            <p className="text-sm font-medium text-[var(--text-primary)]">
              No recurring bills configured yet
            </p>
            <p className="max-w-[60ch] text-xs text-[var(--text-muted)]">
              Add rent, Wi-Fi, mobile recharge, or yearly fees so Safe to Spend reserves money from
              Day 1 without double-charging across devices.
            </p>
            <button
              type="button"
              onClick={openNewRule}
              className="mt-1 h-8 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
            >
              Add First Bill Rule
            </button>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
            {rules.map((rule) => {
              const wallet = walletsById.get(rule.defaultWalletId);
              const subCat = categoriesById.get(rule.subCategoryId);
              const isFocused = focusRuleId === rule.id;
              return (
                <li
                  key={rule.id}
                  className={`flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0 ${
                    isFocused ? 'rounded-lg bg-[var(--accent-soft)]/30 px-2' : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {rule.title}
                      </span>
                      <span className="rounded-md bg-[var(--surface-panel)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                        {FREQUENCY_LABEL[rule.frequency]} · Day {String(rule.dueDay)}
                      </span>
                      {rule.isPaused ? (
                        <span className="rounded-md bg-[var(--status-amber-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-amber-fg)]">
                          Paused
                        </span>
                      ) : null}
                      <span className="rounded-md bg-[var(--surface-panel)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                        {rule.mode === 'auto_deduct' ? 'Auto-Deduct' : 'Reserve + Mark Paid'}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                      {subCat?.name ?? 'Category'} · {wallet?.name ?? 'Wallet'} · Anchor{' '}
                      <span className="tabular-nums">{rule.anchorDate}</span>
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <MoneyAmount
                      paisa={rule.amountPaisa}
                      className="text-sm font-semibold text-[var(--text-primary)]"
                    />
                    <button
                      type="button"
                      disabled={busyId === rule.id}
                      onClick={() => {
                        handleRunAction(rule.id, () =>
                          setRecurringRulePaused(
                            getDefaultSyncOutbox(),
                            getAppDb(),
                            rule.id,
                            !rule.isPaused,
                          ),
                        );
                      }}
                      className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                    >
                      {rule.isPaused ? 'Resume' : 'Pause'}
                    </button>
                    <button
                      type="button"
                      aria-label={`Edit ${rule.title}`}
                      onClick={() => {
                        openEditRule(rule.id);
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      <PencilIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

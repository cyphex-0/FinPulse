import { useMemo, useState } from 'react';
import { DEFAULT_UPCOMING_BILL_REMINDER_DAYS } from '../../../shared/constants';
import { CalendarIcon, GraduationCapIcon, RepeatIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { useAccountingSnapshot } from '../../hooks/useFinPulseData';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useIncomeDrawer } from '../income/income-context';
import { usePendingTuition } from '../tuition/usePendingTuition';
import { useRecurring } from './recurring-context';
import { buildUpcomingBillItems, skipOccurrenceCycle } from './recurring-service';

export interface UpcomingBillsTuitionStripProps {
  onManageRecurring?: () => void;
  onOpenTuition?: () => void;
}

/**
 * Exported Dashboard-ready Upcoming Bills & Tuition Strip for Phase 9's Home bento.
 * Highlights fixed bills due within configured lead days (or overdue) and pending
 * student tuitions with inline Mark Paid / Skip actions.
 */
export function UpcomingBillsTuitionStrip({
  onManageRecurring,
  onOpenTuition,
}: UpcomingBillsTuitionStripProps) {
  const { preferences, todayLocalDate } = usePreferences();
  const { data: snapshot } = useAccountingSnapshot();
  const {
    actions: { openMarkBillPaid },
  } = useRecurring();
  const {
    actions: { openMarkTuitionPaid },
  } = useIncomeDrawer();
  const activeMonthKey = todayLocalDate.slice(0, 7);
  const pendingTuition = usePendingTuition(activeMonthKey);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const leadDays = preferences?.upcomingBillReminderDays ?? DEFAULT_UPCOMING_BILL_REMINDER_DAYS;

  const upcomingBills = useMemo(
    () => buildUpcomingBillItems(snapshot, todayLocalDate, leadDays),
    [snapshot, todayLocalDate, leadDays],
  );

  const totalCount = upcomingBills.length + pendingTuition.items.length;

  return (
    <section
      aria-labelledby="upcoming-strip-title"
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarIcon className="h-4 w-4 text-[var(--accent)]" />
          <h2
            id="upcoming-strip-title"
            className="text-sm font-semibold text-[var(--text-primary)]"
          >
            Upcoming Bills &amp; Tuition
          </h2>
          {totalCount > 0 ? (
            <span className="rounded-full bg-[var(--surface-panel)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)] tabular-nums">
              {totalCount}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {onManageRecurring !== undefined ? (
            <button
              type="button"
              onClick={onManageRecurring}
              className="text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
            >
              Recurring
            </button>
          ) : null}
          {onOpenTuition !== undefined ? (
            <button
              type="button"
              onClick={onOpenTuition}
              className="text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
            >
              Tuition
            </button>
          ) : null}
        </div>
      </div>

      {error !== null ? (
        <p role="alert" className="mt-2 text-xs text-[var(--status-rose-fg)]">
          {error}
        </p>
      ) : null}

      {totalCount === 0 ? (
        <p className="mt-3 text-xs text-[var(--text-muted)]">
          All caught up for the next {String(leadDays)} days. Add recurring bills or tuition
          students to track upcoming dates here.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
          {upcomingBills.map((bill) => {
            const key = `bill:${bill.ruleId}:${bill.cycleKey}`;
            const busy = busyKey === key;
            return (
              <li
                key={key}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                      bill.isOverdue
                        ? 'bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]'
                        : 'bg-[var(--status-amber-bg)] text-[var(--status-amber-fg)]'
                    }`}
                  >
                    <RepeatIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                      {bill.title}
                    </p>
                    <p className="text-xs text-[var(--text-muted)] tabular-nums">
                      {bill.isOverdue
                        ? `Overdue · ${bill.scheduledDate}`
                        : bill.daysUntilDue === 0
                          ? `Due today · ${bill.scheduledDate}`
                          : `In ${String(bill.daysUntilDue)}d · ${bill.scheduledDate}`}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <MoneyAmount
                    paisa={bill.amountPaisa}
                    className="mr-1 text-sm font-semibold text-[var(--text-primary)]"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      openMarkBillPaid({
                        ruleId: bill.ruleId,
                        cycleKey: bill.cycleKey,
                        scheduledDate: bill.scheduledDate,
                        estimatedAmountPaisa: bill.amountPaisa,
                        defaultWalletId: bill.defaultWalletId,
                        title: bill.title,
                      });
                    }}
                    className="h-8 rounded-lg bg-[var(--accent)] px-2.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    Mark Paid
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setError(null);
                      setBusyKey(key);
                      void skipOccurrenceCycle(getDefaultSyncOutbox(), getAppDb(), {
                        ruleId: bill.ruleId,
                        cycleKey: bill.cycleKey,
                        scheduledDate: bill.scheduledDate,
                      })
                        .catch((err: unknown) => {
                          setError(err instanceof Error ? err.message : 'Unable to skip cycle.');
                        })
                        .finally(() => {
                          setBusyKey(null);
                        });
                    }}
                    className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                  >
                    Skip
                  </button>
                </div>
              </li>
            );
          })}

          {pendingTuition.items.map((student) => (
            <li
              key={`tuition:${student.studentId}`}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                    student.isOverdue
                      ? 'bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]'
                      : 'bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
                  }`}
                >
                  <GraduationCapIcon className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                    {student.name}{' '}
                    <span className="ml-1 rounded bg-[var(--surface-panel)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                      {student.status}
                    </span>
                  </p>
                  <p className="text-xs text-[var(--text-muted)] tabular-nums">
                    {student.isOverdue
                      ? `Expected ${student.expectedDate} (overdue)`
                      : student.daysUntilDue === 0
                        ? `Expected today · ${student.expectedDate}`
                        : `Expected ${student.expectedDate}`}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <MoneyAmount
                  paisa={student.remainingPaisa}
                  className="mr-1 text-sm font-semibold text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  onClick={() => {
                    openMarkTuitionPaid(student.studentId, activeMonthKey);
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
  );
}

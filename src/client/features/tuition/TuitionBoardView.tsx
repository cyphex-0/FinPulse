import { useMemo, useState } from 'react';
import { computeTuitionBoard } from '../../../shared/accounting/analytics-and-tuition';
import type { TuitionStatus } from '../../../shared/accounting/types';
import { clampDayToMonth } from '../../../shared/calendar';
import {
  CheckCircleIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  GraduationCapIcon,
  PencilIcon,
  PlusIcon,
} from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { useAccountingSnapshot } from '../../hooks/useFinPulseData';
import { useMonth } from '../../month/month-context';
import { usePrivacyMask } from '../../privacy/privacy-context';
import { PRIVACY_MASK_TEXT } from '../../privacy/privacy-store';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useIncomeDrawer } from '../income/income-context';
import { unarchiveTuitionStudent } from './tuition-service';
import { CreateTuitionStudentDrawer, EditTuitionStudentDrawer } from './TuitionStudentDrawer';

const DATE_LABEL_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

function formatShortLocalDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return DATE_LABEL_FORMATTER.format(new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1)));
}

function getStatusBadgeClasses(status: TuitionStatus): string {
  switch (status) {
    case 'PAID':
      return 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]';
    case 'PARTIAL':
      return 'border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] text-[var(--status-amber-fg)]';
    case 'UNPAID':
      return 'border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]';
  }
}

export function TuitionBoardView({
  focusStudentId,
  onSearchHistoryForStudent,
}: {
  focusStudentId?: string | null;
  onSearchHistoryForStudent?: (studentName: string) => void;
}) {
  const {
    state: { monthKey, monthLabel },
  } = useMonth();
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { data: snapshot, isLoaded } = useAccountingSnapshot();
  const {
    actions: { openMarkTuitionPaid },
  } = useIncomeDrawer();

  const [createOpen, setCreateOpen] = useState(false);
  const [editingStudentId, setEditingStudentId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const board = useMemo(() => computeTuitionBoard(snapshot, monthKey), [snapshot, monthKey]);

  const walletById = useMemo(
    () => new Map(snapshot.wallets.filter((w) => w.deletedAt === null).map((w) => [w.id, w])),
    [snapshot.wallets],
  );
  const studentById = useMemo(
    () =>
      new Map(snapshot.tuitionStudents.filter((s) => s.deletedAt === null).map((s) => [s.id, s])),
    [snapshot.tuitionStudents],
  );
  const archivedStudents = useMemo(
    () =>
      snapshot.tuitionStudents
        .filter((s) => s.deletedAt === null && s.isArchived)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [snapshot.tuitionStudents],
  );

  const linkedIncomeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tx of snapshot.transactions) {
      if (tx.deletedAt === null && tx.kind === 'income' && tx.tuitionStudentId !== null) {
        counts.set(tx.tuitionStudentId, (counts.get(tx.tuitionStudentId) ?? 0) + 1);
      }
    }
    return counts;
  }, [snapshot.transactions]);

  const editingStudent = editingStudentId !== null ? studentById.get(editingStudentId) : undefined;
  const progressPercent =
    board.expectedTotalPaisa > 0
      ? Math.min(100, Math.round((board.receivedTotalPaisa / board.expectedTotalPaisa) * 100))
      : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
            Tuition Board · {monthLabel}
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Status updates automatically when linked income entries are added, edited, or deleted in
            History.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setCreateOpen(true);
          }}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
        >
          <PlusIcon className="h-4 w-4" />
          <span>Add Student</span>
        </button>
      </div>

      {/* Expected vs. Received Summary */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <div>
            <p className="text-xs font-medium text-[var(--text-muted)]">Expected</p>
            <MoneyAmount
              paisa={board.expectedTotalPaisa}
              as="div"
              className="mt-1 text-xl font-semibold tracking-tight text-[var(--text-primary)]"
            />
          </div>
          <div>
            <p className="text-xs font-medium text-[var(--text-muted)]">Received</p>
            <MoneyAmount
              paisa={board.receivedTotalPaisa}
              as="div"
              className="mt-1 text-xl font-semibold tracking-tight text-[var(--status-emerald-fg)]"
            />
          </div>
          <div className="col-span-2 sm:col-span-1">
            <p className="text-xs font-medium text-[var(--text-muted)]">Pending</p>
            <MoneyAmount
              paisa={board.pendingTotalPaisa}
              as="div"
              className={`mt-1 text-xl font-semibold tracking-tight ${
                !isMasked && board.pendingTotalPaisa > 0
                  ? 'text-[var(--status-amber-fg)]'
                  : 'text-[var(--text-primary)]'
              }`}
            />
          </div>
        </div>

        <div className="mt-4">
          <div
            role="progressbar"
            aria-valuenow={isMasked ? undefined : progressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Tuition received progress"
            className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-panel)]"
          >
            <div
              className="h-full rounded-full bg-[var(--status-emerald-fg)] transition-[width] duration-200"
              style={{ width: `${String(isMasked ? 0 : progressPercent)}%` }}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)] tabular-nums">
            <span>{board.paidCount} Paid</span>
            <span>{board.partialCount} Partial</span>
            <span>{board.unpaidCount} Unpaid</span>
            <span className="ml-auto font-medium text-[var(--text-secondary)]">
              {isMasked ? PRIVACY_MASK_TEXT : `${String(progressPercent)}%`} collected
            </span>
          </div>
        </div>
      </div>

      {actionError !== null ? (
        <div
          role="alert"
          className="rounded-xl border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-4 py-3 text-xs text-[var(--status-rose-fg)]"
        >
          {actionError}
        </div>
      ) : null}

      {!isLoaded ? (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-6 text-center text-sm text-[var(--text-muted)]">
          Loading tuition board…
        </div>
      ) : board.students.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] p-8 text-center">
          <GraduationCapIcon className="mx-auto h-7 w-7 text-[var(--text-muted)]" />
          <h3 className="mt-2 text-base font-semibold text-[var(--text-primary)]">
            No Active Students for {monthLabel}
          </h3>
          <p className="mx-auto mt-1 max-w-[46ch] text-sm text-[var(--text-secondary)]">
            Add tuition students to track expected salary dates, mark full or partial payments in 1
            tap, and see expected vs. received totals.
          </p>
          <button
            type="button"
            onClick={() => {
              setCreateOpen(true);
            }}
            className="mt-4 h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            Add First Student
          </button>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {board.students.map((item) => {
            const student = studentById.get(item.studentId);
            const expectedDate = clampDayToMonth(monthKey, item.expectedSalaryDay);
            const defaultWallet =
              item.defaultWalletId !== null ? walletById.get(item.defaultWalletId) : undefined;
            const isHighlighted = focusStudentId === item.studentId;

            return (
              <li
                key={item.studentId}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-[var(--surface-elevated)] px-4 py-3.5 transition-colors ${
                  isHighlighted
                    ? 'border-[var(--accent)] ring-2 ring-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                      {item.name}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${getStatusBadgeClasses(item.status)}`}
                    >
                      {item.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    <span className="tabular-nums">Due {formatShortLocalDate(expectedDate)}</span>
                    {defaultWallet !== undefined
                      ? ` · Default: ${defaultWallet.name}${defaultWallet.isArchived ? ' (Archived)' : ''}`
                      : ''}
                    {student?.note !== null && student?.note !== undefined
                      ? ` · ${student.note}`
                      : ''}
                  </p>
                </div>

                <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end">
                  <div className="text-left sm:text-right">
                    <div className="text-sm font-semibold text-[var(--text-primary)] tabular-nums">
                      <MoneyAmount paisa={item.receivedPaisa} />{' '}
                      <span className="font-normal text-[var(--text-muted)]">
                        / <MoneyAmount paisa={item.monthlyFeePaisa} />
                      </span>
                    </div>
                    {item.status === 'PARTIAL' ? (
                      <p className="text-[11px] text-[var(--status-amber-fg)]">
                        Remaining: <MoneyAmount paisa={item.remainingPaisa} />
                      </p>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {item.status !== 'PAID' ? (
                      <button
                        type="button"
                        onClick={() => {
                          openMarkTuitionPaid(item.studentId, monthKey);
                        }}
                        className="inline-flex h-9 items-center gap-1 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
                      >
                        <CheckCircleIcon className="h-3.5 w-3.5" />
                        <span>{item.status === 'PARTIAL' ? 'Add Payment' : 'Mark Paid'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          openMarkTuitionPaid(item.studentId, monthKey);
                        }}
                        className="inline-flex h-9 items-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                      >
                        + Extra
                      </button>
                    )}

                    {onSearchHistoryForStudent !== undefined &&
                    item.linkedTransactionIds.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          onSearchHistoryForStudent(item.name);
                        }}
                        aria-label={`View ${item.name} payments in History`}
                        title="View payments in History"
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                      >
                        <ExternalLinkIcon className="h-4 w-4" />
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => {
                        setEditingStudentId(item.studentId);
                      }}
                      aria-label={`Edit ${item.name}`}
                      title="Edit student"
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      <PencilIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {archivedStudents.length > 0 ? (
        <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
          <button
            type="button"
            aria-expanded={showArchived}
            onClick={() => {
              setShowArchived((prev) => !prev);
            }}
            className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ChevronDownIcon
              className={`h-4 w-4 transition-transform ${showArchived ? 'rotate-180' : ''}`}
            />
            <span>Archived Students ({archivedStudents.length})</span>
          </button>
          {showArchived ? (
            <ul className="space-y-2">
              {archivedStudents.map((st) => (
                <li
                  key={st.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-3 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold text-[var(--text-primary)]">{st.name}</span>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      Fee: <MoneyAmount paisa={st.monthlyFeePaisa} /> · Archived from{' '}
                      <span className="tabular-nums">{st.archivedFromMonth ?? '—'}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActionError(null);
                      void unarchiveTuitionStudent(getDefaultSyncOutbox(), getAppDb(), st.id).catch(
                        (err: unknown) => {
                          setActionError(
                            err instanceof Error ? err.message : 'Unable to restore student.',
                          );
                        },
                      );
                    }}
                    className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  >
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {createOpen ? (
        <CreateTuitionStudentDrawer
          wallets={snapshot.wallets}
          onClose={() => {
            setCreateOpen(false);
          }}
        />
      ) : null}

      {editingStudent !== undefined ? (
        <EditTuitionStudentDrawer
          student={editingStudent}
          activeMonthKey={monthKey}
          linkedIncomeCount={linkedIncomeCounts.get(editingStudent.id) ?? 0}
          wallets={snapshot.wallets}
          onClose={() => {
            setEditingStudentId(null);
          }}
        />
      ) : null}
    </div>
  );
}

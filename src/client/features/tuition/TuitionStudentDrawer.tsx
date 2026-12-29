import { useRef, useState } from 'react';
import type { MonthKey } from '../../../shared/calendar';
import type { TuitionStudent, Wallet } from '../../../shared/schema';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { DrawerFrame } from '../../components/DrawerFrame';
import { ArchiveIcon, TrashIcon } from '../../components/Icons';
import { WalletPicker } from '../../components/WalletPicker';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import {
  archiveTuitionStudent,
  createTuitionStudent,
  softDeleteTuitionStudentIfUnreferenced,
  updateTuitionStudent,
} from './tuition-service';

function StudentFormFields({
  formId,
  name,
  feeText,
  salaryDay,
  defaultWalletId,
  note,
  wallets,
  includeWalletIds,
  busy,
  onChangeName,
  onChangeFeeText,
  onChangeSalaryDay,
  onChangeWalletId,
  onChangeNote,
}: {
  formId: string;
  name: string;
  feeText: string;
  salaryDay: string;
  defaultWalletId: string;
  note: string;
  wallets: readonly Wallet[];
  includeWalletIds?: readonly string[];
  busy: boolean;
  onChangeName: (v: string) => void;
  onChangeFeeText: (v: string) => void;
  onChangeSalaryDay: (v: string) => void;
  onChangeWalletId: (v: string) => void;
  onChangeNote: (v: string) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <label
          htmlFor={`${formId}-name`}
          className="block text-xs font-medium text-[var(--text-secondary)]"
        >
          Student Name
        </label>
        <input
          id={`${formId}-name`}
          name="studentName"
          type="text"
          autoComplete="off"
          required
          maxLength={120}
          disabled={busy}
          value={name}
          onChange={(event) => {
            onChangeName(event.target.value);
          }}
          placeholder="e.g. Arif / তানভীর…"
          className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <AmountInput
          id={`${formId}-fee`}
          name="monthlyFee"
          label="Monthly Fee"
          value={feeText}
          allowZero={false}
          disabled={busy}
          onChange={onChangeFeeText}
        />

        <div className="space-y-1.5">
          <label
            htmlFor={`${formId}-day`}
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Expected Salary Day (1–31)
          </label>
          <input
            id={`${formId}-day`}
            name="expectedSalaryDay"
            type="number"
            inputMode="numeric"
            min={1}
            max={31}
            required
            disabled={busy}
            value={salaryDay}
            onChange={(event) => {
              onChangeSalaryDay(event.target.value);
            }}
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums"
          />
          <p className="text-[11px] text-[var(--text-muted)]">
            Days 29–31 clamp automatically on shorter months (e.g., Feb 28/29).
          </p>
        </div>
      </div>

      <WalletPicker
        id={`${formId}-wallet`}
        name="defaultWalletId"
        label="Default Receiving Wallet (optional)"
        wallets={wallets}
        filter="all"
        allowEmpty
        emptyLabel="Ask each time"
        value={defaultWalletId}
        disabled={busy}
        {...(includeWalletIds !== undefined ? { includeWalletIds } : {})}
        onChange={onChangeWalletId}
      />

      <div className="space-y-1.5">
        <label
          htmlFor={`${formId}-note`}
          className="block text-xs font-medium text-[var(--text-secondary)]"
        >
          Note (optional)
        </label>
        <input
          id={`${formId}-note`}
          name="note"
          type="text"
          autoComplete="off"
          maxLength={400}
          disabled={busy}
          value={note}
          onChange={(event) => {
            onChangeNote(event.target.value);
          }}
          placeholder="e.g. Class 10 Physics, Sun/Tue/Thu…"
          className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
        />
      </div>
    </div>
  );
}

export function CreateTuitionStudentDrawer({
  wallets,
  onClose,
}: {
  wallets: readonly Wallet[];
  onClose: () => void;
}) {
  const defaultWalletIdFallback =
    wallets.find((w) => w.deletedAt === null && !w.isArchived && w.isDefault && w.isOnBudget)?.id ??
    '';

  const [name, setName] = useState('');
  const [feeText, setFeeText] = useState('');
  const [salaryDay, setSalaryDay] = useState('1');
  const [defaultWalletId, setDefaultWalletId] = useState(defaultWalletIdFallback);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const formId = 'create-student-form';

  const handleSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;
    setError(null);
    const feeParsed = parseAmountInputText(feeText, { allowZero: false });
    if (feeParsed.error !== null || feeParsed.paisa === null) {
      setError(feeParsed.error ?? 'Enter a positive monthly fee.');
      return;
    }
    const dayNum = Number(salaryDay);
    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) {
      setError('Expected salary day must be between 1 and 31.');
      return;
    }
    submittingRef.current = true;
    setBusy(true);
    void createTuitionStudent(getDefaultSyncOutbox(), getAppDb(), {
      name,
      monthlyFeePaisa: feeParsed.paisa,
      expectedSalaryDay: dayNum,
      defaultWalletId: defaultWalletId.length > 0 ? defaultWalletId : null,
      note: note || null,
    })
      .then(() => {
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to add student.');
      })
      .finally(() => {
        submittingRef.current = false;
        setBusy(false);
      });
  };

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="Add Tuition Student"
      description="Track monthly fees, due dates, and dynamic payment status."
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            disabled={busy}
            className="h-10 rounded-lg bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Add Student'}
          </button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        <StudentFormFields
          formId={formId}
          name={name}
          feeText={feeText}
          salaryDay={salaryDay}
          defaultWalletId={defaultWalletId}
          note={note}
          wallets={wallets}
          busy={busy}
          onChangeName={setName}
          onChangeFeeText={setFeeText}
          onChangeSalaryDay={setSalaryDay}
          onChangeWalletId={setDefaultWalletId}
          onChangeNote={setNote}
        />
        {error !== null ? (
          <p
            role="alert"
            className="rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
          >
            {error}
          </p>
        ) : null}
      </form>
    </DrawerFrame>
  );
}

export function EditTuitionStudentDrawer({
  student,
  activeMonthKey,
  linkedIncomeCount,
  wallets,
  onClose,
}: {
  student: TuitionStudent;
  activeMonthKey: MonthKey;
  linkedIncomeCount: number;
  wallets: readonly Wallet[];
  onClose: () => void;
}) {
  const [name, setName] = useState(student.name);
  const [feeText, setFeeText] = useState(() => formatPaisaForInput(student.monthlyFeePaisa));
  const [salaryDay, setSalaryDay] = useState(String(student.expectedSalaryDay));
  const [defaultWalletId, setDefaultWalletId] = useState(student.defaultWalletId ?? '');
  const [note, setNote] = useState(student.note ?? '');
  const [archiveMonth, setArchiveMonth] = useState<MonthKey>(
    student.archivedFromMonth ?? activeMonthKey,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const formId = 'edit-student-form';
  const includeWalletIds = student.defaultWalletId !== null ? [student.defaultWalletId] : undefined;

  const handleSave = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;
    setError(null);
    const feeParsed = parseAmountInputText(feeText, { allowZero: false });
    if (feeParsed.error !== null || feeParsed.paisa === null) {
      setError(feeParsed.error ?? 'Enter a positive monthly fee.');
      return;
    }
    const dayNum = Number(salaryDay);
    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) {
      setError('Expected salary day must be between 1 and 31.');
      return;
    }
    submittingRef.current = true;
    setBusy(true);
    void updateTuitionStudent(getDefaultSyncOutbox(), getAppDb(), student.id, {
      name,
      monthlyFeePaisa: feeParsed.paisa,
      expectedSalaryDay: dayNum,
      defaultWalletId: defaultWalletId.length > 0 ? defaultWalletId : null,
      note: note || null,
    })
      .then(() => {
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to update student.');
      })
      .finally(() => {
        submittingRef.current = false;
        setBusy(false);
      });
  };

  const handleArchive = () => {
    setBusy(true);
    setError(null);
    void archiveTuitionStudent(getDefaultSyncOutbox(), getAppDb(), student.id, archiveMonth)
      .then(() => {
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to archive student.');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const handleDelete = () => {
    setBusy(true);
    setError(null);
    void softDeleteTuitionStudentIfUnreferenced(getDefaultSyncOutbox(), getAppDb(), student.id)
      .then(() => {
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to delete student.');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title={`Edit · ${student.name}`}
      description="Update fee, expected day, default wallet, or archive cleanly."
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          {linkedIncomeCount === 0 ? (
            <button
              type="button"
              disabled={busy}
              onClick={handleDelete}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 text-xs font-semibold text-[var(--status-rose-fg)] hover:brightness-95 disabled:opacity-50"
            >
              <TrashIcon className="h-3.5 w-3.5" />
              <span>Delete</span>
            </button>
          ) : (
            <span className="text-[11px] text-[var(--text-muted)]">
              {linkedIncomeCount} linked payment{linkedIncomeCount === 1 ? '' : 's'} — archive to
              preserve history.
            </span>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              form={formId}
              disabled={busy}
              className="h-10 rounded-lg bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {busy ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSave} className="space-y-4">
        <StudentFormFields
          formId={formId}
          name={name}
          feeText={feeText}
          salaryDay={salaryDay}
          defaultWalletId={defaultWalletId}
          note={note}
          wallets={wallets}
          {...(includeWalletIds !== undefined ? { includeWalletIds } : {})}
          busy={busy}
          onChangeName={setName}
          onChangeFeeText={setFeeText}
          onChangeSalaryDay={setSalaryDay}
          onChangeWalletId={setDefaultWalletId}
          onChangeNote={setNote}
        />

        {!student.isArchived ? (
          <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5">
            <div>
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                Archive Student (Preserves History)
              </h3>
              <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                Hides this student starting in the chosen month while keeping all earlier Tuition
                Boards intact.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[160px] flex-1 space-y-1">
                <label
                  htmlFor={`${formId}-archive-month`}
                  className="block text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  Archive From Month
                </label>
                <input
                  id={`${formId}-archive-month`}
                  name="archivedFromMonth"
                  type="month"
                  placeholder="YYYY-MM…"
                  disabled={busy}
                  value={archiveMonth}
                  onChange={(event) => {
                    setArchiveMonth(event.target.value);
                  }}
                  className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)] tabular-nums"
                />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleArchive}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
              >
                <ArchiveIcon className="h-3.5 w-3.5" />
                <span>Archive</span>
              </button>
            </div>
          </div>
        ) : null}

        {error !== null ? (
          <p
            role="alert"
            className="rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
          >
            {error}
          </p>
        ) : null}
      </form>
    </DrawerFrame>
  );
}

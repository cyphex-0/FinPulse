import { useMemo, useRef, useState } from 'react';
import { computeTuitionBoard } from '../../../shared/accounting/analytics-and-tuition';
import type { MonthKey } from '../../../shared/calendar';
import { DEFAULT_NECESSITY, DEFAULT_PRESET_AMOUNTS_PAISA } from '../../../shared/constants';
import type { Category, TuitionStudent, Wallet } from '../../../shared/schema';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { DrawerFrame } from '../../components/DrawerFrame';
import { MoneyAmount } from '../../components/MoneyAmount';
import { SubCategoryPicker } from '../../components/SubCategoryPicker';
import { WalletPicker } from '../../components/WalletPicker';
import { useAccountingSnapshot } from '../../hooks/useFinPulseData';
import { formatMonthLabel } from '../../month/month-state';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { QuickAddFormBody } from '../transactions/QuickAddDrawer';
import { TagInput } from '../transactions/TagInput';
import { resolveMarkTuitionPaidDefaults } from '../tuition/tuition-service';
import type { OpenNewIncomeOptions } from './income-context';
import {
  createIncomeTransaction,
  findDefaultTuitionSubCategory,
  resolveDefaultIncomeWallet,
} from './income-service';
import { OffBudgetIncomeNotice } from './OffBudgetIncomeNotice';

/**
 * Explicit variant for logging general income (wired to `I` shortcut and
 * Phase 9's Home `+ Add Money` button). Accepts ANY active wallet (On-Budget
 * or Off-Budget Savings/Investment) with a concise Off-Budget helper note.
 */
export function CreateIncomeDrawer({
  wallets,
  categories,
  tagSuggestions,
  preset,
  onClose,
}: {
  wallets: readonly Wallet[];
  categories: readonly Category[];
  tagSuggestions: readonly string[];
  preset?: OpenNewIncomeOptions;
  onClose: () => void;
}) {
  const { preferences, todayLocalDate } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const defaultWallet = resolveDefaultIncomeWallet(wallets);
  const activeIncomeSubs = useMemo(
    () =>
      categories
        .filter(
          (c) =>
            c.deletedAt === null && !c.isArchived && c.parentId !== null && c.role === 'income',
        )
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [categories],
  );
  const tuitionSub = findDefaultTuitionSubCategory(categories);
  const defaultSubId =
    preset?.subCategoryId ??
    (preset?.tuitionStudentId !== undefined ? tuitionSub?.id : undefined) ??
    activeIncomeSubs[0]?.id ??
    '';

  const presetsPaisa =
    preferences !== null && preferences.presetAmountsPaisa.length > 0
      ? preferences.presetAmountsPaisa
      : DEFAULT_PRESET_AMOUNTS_PAISA;

  const canLog = defaultWallet !== null && activeIncomeSubs.length > 0;
  const formId = 'create-income-form';

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="Add Income"
      description="Deposit salary, tuition, dividends, or any inflow to any active wallet."
      size="lg"
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            disabled={busy || !canLog}
            className="h-10 rounded-lg bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Save Income'}
          </button>
        </div>
      }
    >
      {canLog ? (
        <QuickAddFormBody
          formId={formId}
          role="income"
          walletFilter="all"
          wallets={wallets}
          categories={categories}
          tagSuggestions={tagSuggestions}
          presetsPaisa={presetsPaisa}
          busy={busy}
          submitError={error}
          showPresets={false}
          allowSplit
          renderWalletHelper={(selectedWallet) => <OffBudgetIncomeNotice wallet={selectedWallet} />}
          initialState={{
            amountText:
              preset?.amountPaisa !== undefined ? formatPaisaForInput(preset.amountPaisa) : '',
            walletId: preset?.walletId ?? defaultWallet.id,
            subCategoryId: defaultSubId,
            date: preset?.date ?? todayLocalDate,
            necessity: DEFAULT_NECESSITY,
            tags: [],
            note: preset?.note ?? '',
            isSplit: false,
            splitLines: [],
          }}
          onSubmit={(state, totalPaisa, splitLines) => {
            if (submittingRef.current) {
              return;
            }
            submittingRef.current = true;
            setBusy(true);
            setError(null);
            void createIncomeTransaction(getDefaultSyncOutbox(), getAppDb(), {
              walletId: state.walletId,
              totalAmountPaisa: totalPaisa,
              date: state.date,
              subCategoryId: state.isSplit ? null : state.subCategoryId,
              tags: state.tags,
              note: state.note || null,
              tuitionStudentId: preset?.tuitionStudentId ?? null,
              isSplit: state.isSplit,
              splits: splitLines,
            })
              .then(() => {
                onClose();
              })
              .catch((err: unknown) => {
                setError(err instanceof Error ? err.message : 'Unable to save income.');
              })
              .finally(() => {
                submittingRef.current = false;
                setBusy(false);
              });
          }}
        />
      ) : (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 text-sm text-[var(--text-secondary)]">
          Add at least one active wallet and income sub-category before recording income.
        </div>
      )}
    </DrawerFrame>
  );
}

/**
 * Explicit pre-filled 1-tap "Mark Paid" confirmation sheet for Tuition Students.
 * Pre-fills remaining balance when `PARTIAL`, falls back cleanly if the student's
 * default wallet was archived or deleted, and accepts any active destination wallet.
 */
export function MarkTuitionPaidDrawer({
  student,
  monthKey,
  wallets,
  categories,
  tagSuggestions,
  onClose,
}: {
  student: TuitionStudent;
  monthKey: MonthKey;
  wallets: readonly Wallet[];
  categories: readonly Category[];
  tagSuggestions: readonly string[];
  onClose: () => void;
}) {
  const { todayLocalDate } = usePreferences();
  const { data: snapshot } = useAccountingSnapshot();
  const boardItem = useMemo(
    () => computeTuitionBoard(snapshot, monthKey).students.find((s) => s.studentId === student.id),
    [snapshot, monthKey, student.id],
  );
  const initial = useMemo(
    () =>
      resolveMarkTuitionPaidDefaults(
        student,
        boardItem,
        wallets,
        categories,
        monthKey,
        todayLocalDate,
      ),
    [student, boardItem, wallets, categories, monthKey, todayLocalDate],
  );

  const [amountText, setAmountText] = useState(() => formatPaisaForInput(initial.amountPaisa));
  const [walletId, setWalletId] = useState(initial.walletId);
  const [subCategoryId, setSubCategoryId] = useState(initial.subCategoryId);
  const [date, setDate] = useState(initial.date);
  const [note, setNote] = useState(initial.note);
  const [tags, setTags] = useState<string[]>(['tuition']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const selectedWallet = wallets.find((w) => w.id === walletId);
  const monthLabel = formatMonthLabel(monthKey);
  const formId = 'mark-tuition-paid-form';

  const handleSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) {
      return;
    }
    setError(null);
    const parsed = parseAmountInputText(amountText, { allowZero: false });
    if (parsed.error !== null || parsed.paisa === null) {
      setError(parsed.error ?? 'Enter a valid amount greater than 0.');
      return;
    }
    if (walletId.trim().length === 0) {
      setError('Select a destination wallet.');
      return;
    }
    if (subCategoryId.trim().length === 0) {
      setError('Select an income sub-category.');
      return;
    }

    submittingRef.current = true;
    setBusy(true);
    void createIncomeTransaction(getDefaultSyncOutbox(), getAppDb(), {
      walletId,
      totalAmountPaisa: parsed.paisa,
      date,
      subCategoryId,
      tuitionStudentId: student.id,
      tags,
      note: note || null,
    })
      .then(() => {
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to record tuition payment.');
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
      title={`Mark Paid · ${student.name}`}
      description={`Record full or partial tuition payment for ${monthLabel}.`}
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
            disabled={busy || walletId.length === 0 || subCategoryId.length === 0}
            className="h-10 rounded-lg bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Confirm Payment'}
          </button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-3 gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3 text-center text-xs">
          <div>
            <p className="text-[var(--text-muted)]">Monthly Fee</p>
            <MoneyAmount
              paisa={student.monthlyFeePaisa}
              className="mt-0.5 block font-semibold text-[var(--text-primary)]"
            />
          </div>
          <div>
            <p className="text-[var(--text-muted)]">Received</p>
            <MoneyAmount
              paisa={boardItem?.receivedPaisa ?? 0}
              className="mt-0.5 block font-semibold text-[var(--status-emerald-fg)]"
            />
          </div>
          <div>
            <p className="text-[var(--text-muted)]">Remaining</p>
            <MoneyAmount
              paisa={boardItem?.remainingPaisa ?? student.monthlyFeePaisa}
              className="mt-0.5 block font-semibold text-[var(--status-amber-fg)]"
            />
          </div>
        </div>

        <AmountInput
          id={`${formId}-amount`}
          name="amount"
          label="Amount Received"
          value={amountText}
          allowZero={false}
          disabled={busy}
          helperText="Edit to log a partial payment — status updates automatically to PARTIAL or PAID."
          onChange={setAmountText}
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <WalletPicker
            id={`${formId}-wallet`}
            name="walletId"
            label="Destination Wallet"
            wallets={wallets}
            filter="all"
            value={walletId}
            disabled={busy}
            onChange={setWalletId}
          />
          <div className="space-y-1.5">
            <label
              htmlFor={`${formId}-date`}
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Payment Date
            </label>
            <input
              id={`${formId}-date`}
              name="date"
              type="date"
              disabled={busy}
              value={date}
              onChange={(event) => {
                setDate(event.target.value);
              }}
              className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums"
            />
          </div>
        </div>

        <OffBudgetIncomeNotice wallet={selectedWallet} />

        <SubCategoryPicker
          id={`${formId}-subcat`}
          name="subCategoryId"
          label="Income Sub-Category"
          categories={categories}
          role="income"
          value={subCategoryId}
          disabled={busy}
          onChange={setSubCategoryId}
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
            value={note}
            disabled={busy}
            onChange={(event) => {
              setNote(event.target.value);
            }}
            placeholder="e.g. Monthly tuition fee…"
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
          />
        </div>

        <TagInput
          id={`${formId}-tags`}
          name="tags"
          label="Tags (optional)"
          tags={tags}
          suggestions={tagSuggestions}
          disabled={busy}
          onChange={setTags}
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

import { useId, useRef, useState } from 'react';
import { DEFAULT_NECESSITY } from '../../../shared/constants';
import type { RecurringFrequency } from '../../../shared/calendar';
import type { Paisa } from '../../../shared/money';
import type { Category, RecurringRule, Transaction, Wallet } from '../../../shared/schema';
import type { RecurringMode } from './recurring-service';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DrawerFrame } from '../../components/DrawerFrame';
import { TrashIcon } from '../../components/Icons';
import { SubCategoryPicker } from '../../components/SubCategoryPicker';
import { WalletPicker } from '../../components/WalletPicker';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { resolveDefaultExpenseWallet } from '../transactions/transaction-service';
import type { MarkBillPaidOptions } from './recurring-context';
import {
  createRecurringRule,
  markOccurrencePaid,
  softDeleteRecurringRule,
  updateRecurringRule,
} from './recurring-service';

interface RuleFormState {
  title: string;
  amountText: string;
  subCategoryId: string;
  defaultWalletId: string;
  frequency: RecurringFrequency;
  dueDay: string;
  anchorDate: string;
  mode: RecurringMode;
  necessity: Transaction['necessity'];
  note: string;
}

const FREQUENCY_OPTIONS: readonly { id: RecurringFrequency; label: string }[] = [
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'quarterly', label: 'Quarterly' },
  { id: 'yearly', label: 'Yearly' },
];

function RecurringRuleFormBody({
  formId,
  initialState,
  wallets,
  categories,
  includeWalletIds,
  includeCategoryIds,
  busy,
  submitError,
  onSubmit,
}: {
  formId: string;
  initialState: RuleFormState;
  wallets: readonly Wallet[];
  categories: readonly Category[];
  includeWalletIds?: readonly string[];
  includeCategoryIds?: readonly string[];
  busy: boolean;
  submitError: string | null;
  onSubmit: (state: RuleFormState, amountPaisa: Paisa, dueDayNum: number) => void;
}) {
  const [form, setForm] = useState<RuleFormState>(initialState);
  const [fieldErrors, setFieldErrors] = useState<{
    title?: string;
    amount?: string;
    subCategory?: string;
    wallet?: string;
    dueDay?: string;
  }>({});
  const modeRadioName = useId();
  const necessityRadioName = useId();

  const handleSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: typeof fieldErrors = {};
    let firstFocusId: string | null = null;

    if (form.title.trim().length === 0) {
      nextErrors.title = 'Enter a bill title (e.g., Mess Rent, Wi-Fi).';
      firstFocusId ??= `${formId}-title`;
    }
    const amt = parseAmountInputText(form.amountText, { allowZero: false });
    if (amt.error !== null || amt.paisa === null) {
      nextErrors.amount = amt.error ?? 'Enter an estimated bill amount greater than 0.';
      firstFocusId ??= `${formId}-amount`;
    }
    if (form.subCategoryId.trim().length === 0) {
      nextErrors.subCategory = 'Select an expense sub-category.';
      firstFocusId ??= `${formId}-subcat`;
    }
    if (form.defaultWalletId.trim().length === 0) {
      nextErrors.wallet = 'Select a default On-Budget wallet.';
      firstFocusId ??= `${formId}-wallet`;
    }
    const parsedDay = Number(form.dueDay);
    if (!Number.isInteger(parsedDay) || parsedDay < 1 || parsedDay > 31) {
      nextErrors.dueDay = 'Enter a whole number between 1 and 31.';
      firstFocusId ??= `${formId}-due-day`;
    }

    setFieldErrors(nextErrors);
    if (firstFocusId !== null || amt.paisa === null) {
      if (firstFocusId !== null) {
        document.getElementById(firstFocusId)?.focus();
      }
      return;
    }
    onSubmit(form, amt.paisa, parsedDay);
  };

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <label
          htmlFor={`${formId}-title`}
          className="block text-xs font-medium text-[var(--text-secondary)]"
        >
          Bill Title
        </label>
        <input
          id={`${formId}-title`}
          name="title"
          type="text"
          autoComplete="off"
          maxLength={120}
          disabled={busy}
          value={form.title}
          onChange={(event) => {
            setForm((prev) => ({ ...prev, title: event.target.value }));
            if (fieldErrors.title !== undefined) {
              setFieldErrors((prev) => {
                const rest = { ...prev };
                delete rest.title;
                return rest;
              });
            }
          }}
          placeholder="e.g. Wi-Fi, Rent, Mobile Recharge…"
          className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70 disabled:opacity-50"
        />
        {fieldErrors.title !== undefined ? (
          <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
            {fieldErrors.title}
          </p>
        ) : null}
      </div>

      <div className="space-y-1">
        <AmountInput
          id={`${formId}-amount`}
          name="amount"
          label="Estimated Amount"
          value={form.amountText}
          allowZero={false}
          disabled={busy}
          placeholder="e.g. 1200…"
          helperText="Variable bills (like electricity) can be edited when marking paid."
          onChange={(amountText) => {
            setForm((prev) => ({ ...prev, amountText }));
            if (fieldErrors.amount !== undefined) {
              setFieldErrors((prev) => {
                const rest = { ...prev };
                delete rest.amount;
                return rest;
              });
            }
          }}
        />
        {fieldErrors.amount !== undefined ? (
          <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
            {fieldErrors.amount}
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <SubCategoryPicker
            id={`${formId}-subcat`}
            name="subCategoryId"
            label="Expense Sub-Category"
            categories={categories}
            role="expense"
            value={form.subCategoryId}
            disabled={busy}
            {...(includeCategoryIds !== undefined ? { includeCategoryIds } : {})}
            onChange={(subCategoryId) => {
              setForm((prev) => ({ ...prev, subCategoryId }));
              if (fieldErrors.subCategory !== undefined) {
                setFieldErrors((prev) => {
                  const rest = { ...prev };
                  delete rest.subCategory;
                  return rest;
                });
              }
            }}
          />
          {fieldErrors.subCategory !== undefined ? (
            <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
              {fieldErrors.subCategory}
            </p>
          ) : null}
        </div>
        <div className="space-y-1">
          <WalletPicker
            id={`${formId}-wallet`}
            name="defaultWalletId"
            label="Default Wallet (On-Budget)"
            wallets={wallets}
            filter="on_budget"
            value={form.defaultWalletId}
            disabled={busy}
            {...(includeWalletIds !== undefined ? { includeWalletIds } : {})}
            onChange={(defaultWalletId) => {
              setForm((prev) => ({ ...prev, defaultWalletId }));
              if (fieldErrors.wallet !== undefined) {
                setFieldErrors((prev) => {
                  const rest = { ...prev };
                  delete rest.wallet;
                  return rest;
                });
              }
            }}
          />
          {fieldErrors.wallet !== undefined ? (
            <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
              {fieldErrors.wallet}
            </p>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <label
            htmlFor={`${formId}-frequency`}
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Frequency
          </label>
          <select
            id={`${formId}-frequency`}
            name="frequency"
            disabled={busy}
            value={form.frequency}
            onChange={(event) => {
              setForm((prev) => ({
                ...prev,
                frequency: event.target.value as RecurringFrequency,
              }));
            }}
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] disabled:opacity-50"
          >
            {FREQUENCY_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor={`${formId}-due-day`}
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Due Day (1–31)
          </label>
          <input
            id={`${formId}-due-day`}
            name="dueDay"
            type="number"
            inputMode="numeric"
            min={1}
            max={31}
            step={1}
            disabled={busy}
            value={form.dueDay}
            onChange={(event) => {
              setForm((prev) => ({ ...prev, dueDay: event.target.value }));
              if (fieldErrors.dueDay !== undefined) {
                setFieldErrors((prev) => {
                  const rest = { ...prev };
                  delete rest.dueDay;
                  return rest;
                });
              }
            }}
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums disabled:opacity-50"
          />
          {fieldErrors.dueDay !== undefined ? (
            <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
              {fieldErrors.dueDay}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor={`${formId}-anchor`}
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Anchor Date
          </label>
          <input
            id={`${formId}-anchor`}
            name="anchorDate"
            type="date"
            disabled={busy}
            value={form.anchorDate}
            onChange={(event) => {
              setForm((prev) => ({ ...prev, anchorDate: event.target.value }));
            }}
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums disabled:opacity-50"
          />
        </div>
      </div>

      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        Days 29–31 clamp cleanly to month-end on shorter months (including Feb 28/29). Anchor date
        sets Weekly, Quarterly, and Yearly cadence; automatic runs never backfill months earlier
        than rule creation.
      </p>

      <fieldset className="space-y-2" disabled={busy}>
        <legend className="text-xs font-medium text-[var(--text-secondary)]">
          Processing Mode
        </legend>
        <div className="grid grid-cols-1 gap-2">
          {(
            [
              {
                id: 'reserve_manual' as const,
                title: 'Budget Reserve + 1-Tap Mark Paid (Default)',
                desc: 'Reserves in Safe to Spend from Day 1. Deducts from wallet only when you tap Mark Paid.',
              },
              {
                id: 'auto_deduct' as const,
                title: 'Auto-Deduct on Due Date',
                desc: 'Automatically logs an expense dated on the due date with Undo and cross-device dedup safety.',
              },
            ] as const
          ).map((option) => {
            const selected = form.mode === option.id;
            return (
              <label
                key={option.id}
                className={`block cursor-pointer rounded-xl border p-3 text-left transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--focus-ring)] ${
                  selected
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]/60 text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                <input
                  type="radio"
                  name={modeRadioName}
                  value={option.id}
                  checked={selected}
                  onChange={() => {
                    setForm((prev) => ({ ...prev, mode: option.id }));
                  }}
                  className="sr-only"
                />
                <span className="block text-xs font-semibold text-[var(--text-primary)]">
                  {option.title}
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-[var(--text-muted)]">
                  {option.desc}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="space-y-1.5" disabled={busy}>
        <legend className="text-xs font-medium text-[var(--text-secondary)]">Classification</legend>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              { id: 'essential', label: 'Essential' },
              { id: 'want', label: 'Want' },
            ] as const
          ).map((opt) => {
            const selected = form.necessity === opt.id;
            return (
              <label
                key={opt.id}
                className={`flex min-h-[40px] cursor-pointer items-center justify-center rounded-lg border px-3 text-xs font-semibold transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--focus-ring)] ${
                  selected
                    ? opt.id === 'essential'
                      ? 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
                      : 'border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] text-[var(--status-amber-fg)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                <input
                  type="radio"
                  name={necessityRadioName}
                  value={opt.id}
                  checked={selected}
                  onChange={() => {
                    setForm((prev) => ({ ...prev, necessity: opt.id }));
                  }}
                  className="sr-only"
                />
                {opt.label}
              </label>
            );
          })}
        </div>
      </fieldset>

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
          maxLength={300}
          disabled={busy}
          value={form.note}
          onChange={(event) => {
            setForm((prev) => ({ ...prev, note: event.target.value }));
          }}
          placeholder="e.g. Account number or provider…"
          className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70 disabled:opacity-50"
        />
      </div>

      {submitError !== null ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
        >
          {submitError}
        </p>
      ) : null}
    </form>
  );
}

export function CreateRecurringRuleDrawer({
  wallets,
  categories,
  onSaved,
  onClose,
}: {
  wallets: readonly Wallet[];
  categories: readonly Category[];
  onSaved: (ruleId: string) => void;
  onClose: () => void;
}) {
  const { todayLocalDate } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const defaultWallet = resolveDefaultExpenseWallet(wallets);
  const firstExpenseSub = categories.find(
    (c) => c.deletedAt === null && !c.isArchived && c.parentId !== null && c.role === 'expense',
  );
  const defaultDay = String(Number(todayLocalDate.slice(8, 10)) || 1);
  const formId = 'create-recurring-rule-form';
  const canCreate = defaultWallet !== null && firstExpenseSub !== undefined;

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="New Recurring Bill"
      description="Automate fixed expenses with monthly reserves or safe auto-deduct."
      size="lg"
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
            disabled={busy || !canCreate}
            className="h-10 rounded-lg bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Create Bill Rule'}
          </button>
        </div>
      }
    >
      {canCreate ? (
        <RecurringRuleFormBody
          formId={formId}
          wallets={wallets}
          categories={categories}
          busy={busy}
          submitError={error}
          initialState={{
            title: '',
            amountText: '',
            subCategoryId: firstExpenseSub.id,
            defaultWalletId: defaultWallet.id,
            frequency: 'monthly',
            dueDay: defaultDay,
            anchorDate: todayLocalDate,
            mode: 'reserve_manual',
            necessity: DEFAULT_NECESSITY,
            note: '',
          }}
          onSubmit={(state, amountPaisa, dueDayNum) => {
            if (submittingRef.current) return;
            submittingRef.current = true;
            setBusy(true);
            setError(null);
            void createRecurringRule(getDefaultSyncOutbox(), getAppDb(), {
              title: state.title,
              amountPaisa,
              subCategoryId: state.subCategoryId,
              defaultWalletId: state.defaultWalletId,
              frequency: state.frequency,
              dueDay: dueDayNum,
              anchorDate: state.anchorDate,
              mode: state.mode,
              necessity: state.necessity,
              note: state.note || null,
            })
              .then((saved) => {
                onSaved(saved.id);
                onClose();
              })
              .catch((err: unknown) => {
                setError(err instanceof Error ? err.message : 'Unable to save recurring bill.');
              })
              .finally(() => {
                submittingRef.current = false;
                setBusy(false);
              });
          }}
        />
      ) : (
        <p className="text-sm text-[var(--text-secondary)]">
          Add at least one active On-Budget wallet and expense sub-category before creating
          recurring bills.
        </p>
      )}
    </DrawerFrame>
  );
}

export function EditRecurringRuleDrawer({
  rule,
  wallets,
  categories,
  onSaved,
  onClose,
}: {
  rule: RecurringRule;
  wallets: readonly Wallet[];
  categories: readonly Category[];
  onSaved: (ruleId: string) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const submittingRef = useRef(false);
  const formId = 'edit-recurring-rule-form';

  return (
    <>
      <DrawerFrame
        open
        onClose={onClose}
        title="Edit Recurring Bill"
        description={
          rule.isPaused ? 'This rule is currently paused.' : 'Updates apply to future cycles.'
        }
        size="lg"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirmDeleteOpen(true);
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 text-xs font-semibold text-[var(--status-rose-fg)] hover:brightness-95 disabled:opacity-50"
            >
              <TrashIcon className="h-3.5 w-3.5" />
              <span>Delete Rule</span>
            </button>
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
        <RecurringRuleFormBody
          formId={formId}
          wallets={wallets}
          categories={categories}
          includeWalletIds={[rule.defaultWalletId]}
          includeCategoryIds={[rule.subCategoryId]}
          busy={busy}
          submitError={error}
          initialState={{
            title: rule.title,
            amountText: formatPaisaForInput(rule.amountPaisa),
            subCategoryId: rule.subCategoryId,
            defaultWalletId: rule.defaultWalletId,
            frequency: rule.frequency,
            dueDay: String(rule.dueDay),
            anchorDate: rule.anchorDate,
            mode: rule.mode,
            necessity: rule.necessity,
            note: rule.note ?? '',
          }}
          onSubmit={(state, amountPaisa, dueDayNum) => {
            if (submittingRef.current) return;
            submittingRef.current = true;
            setBusy(true);
            setError(null);
            void updateRecurringRule(getDefaultSyncOutbox(), getAppDb(), rule.id, {
              title: state.title,
              amountPaisa,
              subCategoryId: state.subCategoryId,
              defaultWalletId: state.defaultWalletId,
              frequency: state.frequency,
              dueDay: dueDayNum,
              anchorDate: state.anchorDate,
              mode: state.mode,
              necessity: state.necessity,
              note: state.note || null,
            })
              .then((saved) => {
                onSaved(saved.id);
                onClose();
              })
              .catch((err: unknown) => {
                setError(err instanceof Error ? err.message : 'Unable to update recurring bill.');
              })
              .finally(() => {
                submittingRef.current = false;
                setBusy(false);
              });
          }}
        />
      </DrawerFrame>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete Recurring Rule?"
        description={`Deleting “${rule.title}” stops future reserves and auto-deductions. Past transactions remain intact in History.`}
        confirmLabel="Delete Rule"
        tone="danger"
        onCancel={() => {
          setConfirmDeleteOpen(false);
        }}
        onConfirm={() => {
          setConfirmDeleteOpen(false);
          setBusy(true);
          void softDeleteRecurringRule(getDefaultSyncOutbox(), getAppDb(), rule.id)
            .then(() => {
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to delete recurring rule.');
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      />
    </>
  );
}

export function MarkBillPaidDrawer({
  bill,
  wallets,
  onClose,
}: {
  bill: MarkBillPaidOptions;
  wallets: readonly Wallet[];
  onClose: () => void;
}) {
  const { todayLocalDate } = usePreferences();
  const fallbackWallet = resolveDefaultExpenseWallet(wallets);
  const initialWalletId =
    bill.defaultWalletId !== null &&
    wallets.some(
      (w) => w.id === bill.defaultWalletId && w.deletedAt === null && !w.isArchived && w.isOnBudget,
    )
      ? bill.defaultWalletId
      : (fallbackWallet?.id ?? '');

  const [amountText, setAmountText] = useState(formatPaisaForInput(bill.estimatedAmountPaisa));
  const [walletId, setWalletId] = useState(initialWalletId);
  // Default payment date to todayLocalDate so settling an overdue manual bill does not
  // silently backdate into a closed prior month (user can still edit if desired).
  const [date, setDate] = useState(todayLocalDate);
  const [note, setNote] = useState(bill.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const formId = 'mark-bill-paid-form';

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title={`Mark Paid: ${bill.title}`}
      description={`Cycle ${bill.cycleKey} · Scheduled ${bill.scheduledDate}. Edit the amount if this bill varied.`}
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
            disabled={busy || walletId.length === 0}
            className="h-10 rounded-lg bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Confirm Paid'}
          </button>
        </div>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          const parsed = parseAmountInputText(amountText, { allowZero: false });
          if (parsed.error !== null || parsed.paisa === null) {
            setError(parsed.error ?? 'Enter a valid payment amount greater than 0.');
            return;
          }
          if (walletId.trim().length === 0) {
            setError('Select an On-Budget wallet.');
            return;
          }
          if (submittingRef.current) return;
          submittingRef.current = true;
          setBusy(true);
          void markOccurrencePaid(getDefaultSyncOutbox(), getAppDb(), {
            ruleId: bill.ruleId,
            cycleKey: bill.cycleKey,
            scheduledDate: bill.scheduledDate,
            amountPaisa: parsed.paisa,
            walletId,
            date,
            note: note || null,
          })
            .then(() => {
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to mark bill paid.');
            })
            .finally(() => {
              submittingRef.current = false;
              setBusy(false);
            });
        }}
        className="space-y-4"
      >
        <AmountInput
          id={`${formId}-amount`}
          name="amount"
          label="Actual Amount Paid"
          value={amountText}
          allowZero={false}
          disabled={busy}
          onChange={setAmountText}
        />

        <WalletPicker
          id={`${formId}-wallet`}
          name="walletId"
          label="Pay From (On-Budget)"
          wallets={wallets}
          filter="on_budget"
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
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums disabled:opacity-50"
          />
        </div>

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
            maxLength={300}
            disabled={busy}
            value={note}
            placeholder="e.g. Paid via bKash or receipt ref…"
            onChange={(event) => {
              setNote(event.target.value);
            }}
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70 disabled:opacity-50"
          />
        </div>

        {error !== null ? (
          <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
            {error}
          </p>
        ) : null}
      </form>
    </DrawerFrame>
  );
}

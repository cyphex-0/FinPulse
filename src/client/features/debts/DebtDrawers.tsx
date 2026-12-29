import { useRef, useState } from 'react';
import type { Paisa } from '../../../shared/money';
import type { Contact, DebtEntry, Wallet } from '../../../shared/schema';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { DrawerFrame } from '../../components/DrawerFrame';
import { InfoIcon, TrashIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { WalletPicker } from '../../components/WalletPicker';
import { usePreferences } from '../../preferences/preferences-context';
import { usePrivacyMask } from '../../privacy/privacy-context';
import { formatMaskedAmount } from '../../privacy/privacy-store';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useUndoToast } from '../transactions/undo-toast-context';
import {
  addDebtEntry,
  createContactWithInitialDebt,
  restoreDeletedDebtEntry,
  softDeleteDebtEntryWithCascade,
  updateDebtEntryWithCascade,
} from './debt-service';

function resolveDefaultOnBudgetWalletId(wallets: readonly Wallet[]): string {
  const active = wallets
    .filter((w) => w.deletedAt === null && !w.isArchived && w.isOnBudget)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  return active.find((w) => w.isDefault)?.id ?? active[0]?.id ?? '';
}

function DebtModeToggle({
  direction,
  value,
  disabled,
  onChange,
}: {
  direction: Contact['direction'];
  value: 'new_with_wallet' | 'old_existing_due';
  disabled: boolean;
  onChange: (next: 'new_with_wallet' | 'old_existing_due') => void;
}) {
  const walletLabel = direction === 'receivable' ? 'Deduct from Wallet' : 'Add to Wallet';
  const walletDesc =
    direction === 'receivable'
      ? 'Moves money out of an On-Budget wallet (cashflow-isolated).'
      : 'Adds borrowed cash into an On-Budget wallet (cashflow-isolated).';

  return (
    <div className="space-y-1.5">
      <span className="block text-xs font-medium text-[var(--text-secondary)]">Entry Mode</span>
      <div
        role="radiogroup"
        aria-label="Debt entry mode"
        className="grid grid-cols-1 gap-2 sm:grid-cols-2"
      >
        {(
          [
            { id: 'new_with_wallet', label: walletLabel, desc: walletDesc },
            {
              id: 'old_existing_due',
              label: 'Old / Existing Due',
              desc: 'Pre-app balance. Zero change to any wallet balance.',
            },
          ] as const
        ).map((opt) => {
          const selected = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => {
                onChange(opt.id);
              }}
              className={`rounded-xl border p-3 text-left transition-colors ${
                selected
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                  : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="block text-xs font-semibold">{opt.label}</span>
              <span className="mt-0.5 block text-[11px] leading-snug opacity-85">{opt.desc}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function OnBudgetDebtWalletNote() {
  return (
    <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
      <InfoIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        Uses On-Budget wallets so Off-Budget wealth flows stay exact. For Savings/Investments,
        transfer to an On-Budget wallet first.
      </span>
    </p>
  );
}

function RepaymentImpactPreview({
  direction,
  wallet,
  includeDirectRepaymentsInMonthlySavings,
}: {
  direction: Contact['direction'];
  wallet: Wallet | undefined;
  includeDirectRepaymentsInMonthlySavings: boolean;
}) {
  if (wallet === undefined) {
    return null;
  }

  let message: string;
  if (direction === 'receivable' && wallet.isOnBudget) {
    message =
      'Raises this On-Budget wallet and lowers Net Lending Outflow. Total Income and Monthly Savings stay untouched.';
  } else if (direction === 'receivable' && !wallet.isOnBudget) {
    const bucket = wallet.containerType === 'investment' ? 'Investments' : 'Liquid Savings';
    message = includeDirectRepaymentsInMonthlySavings
      ? `Adds straight to Off-Budget ${bucket} without inflating Total Income. Counted in This Month’s Savings (Settings toggle is ON).`
      : `Adds straight to Off-Budget ${bucket} without inflating Total Income. Excluded from This Month’s Savings (Settings toggle is OFF).`;
  } else if (direction === 'payable' && wallet.isOnBudget) {
    message =
      'Lowers this On-Budget wallet and increases Net Lending Outflow. Monthly Expense and Spending Limit stay untouched.';
  } else {
    const bucket = wallet.containerType === 'investment' ? 'Investments' : 'Liquid Savings';
    message = `Withdraws directly from Off-Budget ${bucket} and counts in Withdrawn This Month. Monthly Expense stays untouched.`;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-start gap-2 rounded-lg border border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] px-3 py-2 text-xs leading-relaxed text-[var(--status-slate-fg)]"
    >
      <InfoIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <p>{message}</p>
    </div>
  );
}

export function CreateContactWithDebtDrawer({
  direction,
  wallets,
  onClose,
}: {
  direction: Contact['direction'];
  wallets: readonly Wallet[];
  onClose: () => void;
}) {
  const { todayLocalDate } = usePreferences();
  const [name, setName] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [eventType, setEventType] = useState<'new_with_wallet' | 'old_existing_due'>(
    'new_with_wallet',
  );
  const [amountText, setAmountText] = useState('');
  const [date, setDate] = useState(todayLocalDate);
  const [walletId, setWalletId] = useState(() => resolveDefaultOnBudgetWalletId(wallets));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const formId = 'create-contact-debt-form';
  const title =
    direction === 'receivable' ? 'Add Receivable (“Owed to Me”)' : 'Add Payable (“I Owe”)';

  const handleSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;
    setError(null);
    const parsed = parseAmountInputText(amountText, { allowZero: false });
    if (parsed.error !== null || parsed.paisa === null) {
      setError(parsed.error ?? 'Enter a positive amount.');
      return;
    }
    if (eventType === 'new_with_wallet' && walletId.length === 0) {
      setError('Select an On-Budget wallet or switch to Old / Existing Due.');
      return;
    }

    submittingRef.current = true;
    setBusy(true);
    void createContactWithInitialDebt(getDefaultSyncOutbox(), getAppDb(), {
      name,
      direction,
      dueDate: dueDate.length > 0 ? dueDate : null,
      eventType,
      amountPaisa: parsed.paisa,
      date,
      walletId: eventType === 'new_with_wallet' ? walletId : null,
      note: note || null,
    })
      .then(() => {
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to save entry.');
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
      title={title}
      description="Cashflow-isolated — excluded from Income, Expense, and Spending Limits."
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
            disabled={busy}
            className="h-10 rounded-lg bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Save Entry'}
          </button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor={`${formId}-name`}
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Person / Contact Name
            </label>
            <input
              id={`${formId}-name`}
              name="contactName"
              type="text"
              autoComplete="off"
              required
              maxLength={120}
              disabled={busy}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
              placeholder="e.g. Rahim / রহিম ভাই…"
              className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`${formId}-due`}
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Due Date (optional)
            </label>
            <input
              id={`${formId}-due`}
              name="dueDate"
              type="date"
              disabled={busy}
              value={dueDate}
              onChange={(event) => {
                setDueDate(event.target.value);
              }}
              className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums"
            />
          </div>
        </div>

        <DebtModeToggle
          direction={direction}
          value={eventType}
          disabled={busy}
          onChange={setEventType}
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <AmountInput
            id={`${formId}-amount`}
            name="amount"
            label="Amount"
            value={amountText}
            allowZero={false}
            disabled={busy}
            onChange={setAmountText}
          />
          <div className="space-y-1.5">
            <label
              htmlFor={`${formId}-date`}
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Date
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

        {eventType === 'new_with_wallet' ? (
          <div className="space-y-1.5">
            <WalletPicker
              id={`${formId}-wallet`}
              name="walletId"
              label={
                direction === 'receivable' ? 'From Wallet (On-Budget)' : 'To Wallet (On-Budget)'
              }
              wallets={wallets}
              filter="on_budget"
              value={walletId}
              disabled={busy}
              onChange={setWalletId}
            />
            <OnBudgetDebtWalletNote />
          </div>
        ) : null}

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
              setNote(event.target.value);
            }}
            placeholder={
              eventType === 'old_existing_due' ? 'e.g. Pre-app balance…' : 'e.g. Emergency help…'
            }
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
          />
        </div>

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

export function AddDebtMovementDrawer({
  contact,
  wallets,
  onClose,
}: {
  contact: Contact;
  wallets: readonly Wallet[];
  onClose: () => void;
}) {
  const { todayLocalDate } = usePreferences();
  const [eventType, setEventType] = useState<'new_with_wallet' | 'old_existing_due'>(
    'new_with_wallet',
  );
  const [amountText, setAmountText] = useState('');
  const [date, setDate] = useState(todayLocalDate);
  const [walletId, setWalletId] = useState(() => resolveDefaultOnBudgetWalletId(wallets));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const formId = 'add-debt-movement-form';
  const heading =
    contact.direction === 'receivable'
      ? `Add Lending · ${contact.name}`
      : `Add Borrowing · ${contact.name}`;

  const handleSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;
    setError(null);
    const parsed = parseAmountInputText(amountText, { allowZero: false });
    if (parsed.error !== null || parsed.paisa === null) {
      setError(parsed.error ?? 'Enter a positive amount.');
      return;
    }
    if (eventType === 'new_with_wallet' && walletId.length === 0) {
      setError('Select an On-Budget wallet or switch to Old / Existing Due.');
      return;
    }
    submittingRef.current = true;
    setBusy(true);
    void addDebtEntry(getDefaultSyncOutbox(), getAppDb(), {
      contactId: contact.id,
      eventType,
      amountPaisa: parsed.paisa,
      date,
      walletId: eventType === 'new_with_wallet' ? walletId : null,
      note: note || null,
    })
      .then(() => {
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to add entry.');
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
      title={heading}
      description="Adds to this person’s balance (resumes automatically if settled)."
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
            {busy ? 'Saving…' : 'Add Entry'}
          </button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        <DebtModeToggle
          direction={contact.direction}
          value={eventType}
          disabled={busy}
          onChange={setEventType}
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <AmountInput
            id={`${formId}-amount`}
            name="amount"
            label="Amount"
            value={amountText}
            allowZero={false}
            disabled={busy}
            onChange={setAmountText}
          />
          <div className="space-y-1.5">
            <label
              htmlFor={`${formId}-date`}
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Date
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

        {eventType === 'new_with_wallet' ? (
          <div className="space-y-1.5">
            <WalletPicker
              id={`${formId}-wallet`}
              name="walletId"
              label={
                contact.direction === 'receivable'
                  ? 'From Wallet (On-Budget)'
                  : 'To Wallet (On-Budget)'
              }
              wallets={wallets}
              filter="on_budget"
              value={walletId}
              disabled={busy}
              onChange={setWalletId}
            />
            <OnBudgetDebtWalletNote />
          </div>
        ) : null}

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
            placeholder="Add context…"
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
          />
        </div>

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

export function RepayDebtDrawer({
  contact,
  outstandingPaisa,
  wallets,
  onClose,
}: {
  contact: Contact;
  outstandingPaisa: Paisa;
  wallets: readonly Wallet[];
  onClose: () => void;
}) {
  const { preferences, todayLocalDate, formatOptions } = usePreferences();
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const defaultWalletId =
    wallets.find((w) => w.deletedAt === null && !w.isArchived && w.isDefault && w.isOnBudget)?.id ??
    wallets.find((w) => w.deletedAt === null && !w.isArchived)?.id ??
    '';

  const [amountText, setAmountText] = useState('');
  const [date, setDate] = useState(todayLocalDate);
  const [walletId, setWalletId] = useState(defaultWalletId);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const selectedWallet = wallets.find((w) => w.id === walletId);
  const parsedAmount =
    amountText.trim().length > 0 ? parseAmountInputText(amountText, { allowZero: false }) : null;
  const isOverRepaying =
    parsedAmount !== null && parsedAmount.paisa !== null && parsedAmount.paisa > outstandingPaisa;

  const includeDirectRepaymentsInMonthlySavings =
    preferences?.includeDirectRepaymentsInMonthlySavings ?? false;
  const formId = 'repay-debt-form';

  const handleSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;
    setError(null);

    if (outstandingPaisa <= 0) {
      setError(`${contact.name} is already settled.`);
      return;
    }
    const parsed = parseAmountInputText(amountText, { allowZero: false });
    if (parsed.error !== null || parsed.paisa === null) {
      setError(parsed.error ?? 'Enter a valid repayment amount.');
      return;
    }
    if (parsed.paisa > outstandingPaisa) {
      setError(
        `Amount exceeds the outstanding balance of ${formatMaskedAmount(outstandingPaisa, isMasked, formatOptions)}.`,
      );
      return;
    }
    if (walletId.length === 0) {
      setError('Select a wallet for this repayment.');
      return;
    }

    submittingRef.current = true;
    setBusy(true);
    void addDebtEntry(getDefaultSyncOutbox(), getAppDb(), {
      contactId: contact.id,
      eventType: 'repayment',
      amountPaisa: parsed.paisa,
      date,
      walletId,
      note: note || null,
    })
      .then(() => {
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to record repayment.');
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
      title={
        contact.direction === 'receivable'
          ? `Receive Payment · ${contact.name}`
          : `Pay Back · ${contact.name}`
      }
      description="Partial or full repayment to any On-Budget or Off-Budget wallet."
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
            disabled={busy || isOverRepaying || outstandingPaisa <= 0}
            className="h-10 rounded-lg bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Confirm Repayment'}
          </button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-3 text-sm">
          <span className="text-[var(--text-secondary)]">Current Outstanding</span>
          <div className="flex items-center gap-2">
            <MoneyAmount
              paisa={outstandingPaisa}
              className="font-semibold text-[var(--text-primary)]"
            />
            {outstandingPaisa > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setAmountText(formatPaisaForInput(outstandingPaisa));
                }}
                className="h-7 rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                Pay Full
              </button>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <AmountInput
              id={`${formId}-amount`}
              name="amount"
              label="Repayment Amount"
              value={amountText}
              allowZero={false}
              disabled={busy}
              onChange={setAmountText}
            />
            {isOverRepaying ? (
              <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
                Cannot exceed outstanding balance of{' '}
                {formatMaskedAmount(outstandingPaisa, isMasked, formatOptions)}.
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor={`${formId}-date`}
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Date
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

        <WalletPicker
          id={`${formId}-wallet`}
          name="walletId"
          label={contact.direction === 'receivable' ? 'Destination Wallet' : 'Source Wallet'}
          wallets={wallets}
          filter="all"
          value={walletId}
          disabled={busy}
          onChange={setWalletId}
        />

        <RepaymentImpactPreview
          direction={contact.direction}
          wallet={selectedWallet}
          includeDirectRepaymentsInMonthlySavings={includeDirectRepaymentsInMonthlySavings}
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
            placeholder="e.g. Partial bank transfer…"
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
          />
        </div>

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

export function EditDebtEntryDrawer({
  contact,
  entry,
  wallets,
  onClose,
}: {
  contact: Contact;
  entry: DebtEntry;
  wallets: readonly Wallet[];
  onClose: () => void;
}) {
  const { preferences } = usePreferences();
  const { showUndoToast } = useUndoToast();
  const isOldDue = entry.eventType === 'old_existing_due';
  const walletFilter: 'on_budget' | 'all' =
    entry.eventType === 'new_with_wallet' ? 'on_budget' : 'all';

  const [amountText, setAmountText] = useState(() => formatPaisaForInput(entry.amountPaisa));
  const [date, setDate] = useState(entry.date);
  const [walletId, setWalletId] = useState(entry.walletId ?? '');
  const [note, setNote] = useState(entry.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const selectedWallet = wallets.find((w) => w.id === walletId);
  const includeWalletIds = entry.walletId !== null ? [entry.walletId] : undefined;
  const formId = 'edit-debt-entry-form';

  const handleSave = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;
    setError(null);
    const parsed = parseAmountInputText(amountText, { allowZero: false });
    if (parsed.error !== null || parsed.paisa === null) {
      setError(parsed.error ?? 'Enter a positive amount.');
      return;
    }
    submittingRef.current = true;
    setBusy(true);
    void updateDebtEntryWithCascade(getDefaultSyncOutbox(), getAppDb(), entry.id, {
      amountPaisa: parsed.paisa,
      date,
      ...(!isOldDue ? { walletId } : {}),
      note: note || null,
    })
      .then(() => {
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to update debt entry.');
      })
      .finally(() => {
        submittingRef.current = false;
        setBusy(false);
      });
  };

  const handleDelete = () => {
    setBusy(true);
    setError(null);
    void softDeleteDebtEntryWithCascade(getDefaultSyncOutbox(), getAppDb(), entry.id)
      .then((payload) => {
        if (payload !== null) {
          showUndoToast({
            message: payload.label,
            onUndo: async () => {
              await restoreDeletedDebtEntry(getDefaultSyncOutbox(), getAppDb(), payload);
            },
          });
        }
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to delete entry.');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="Edit Debt Entry"
      description={
        isOldDue
          ? `Old / Existing Due for ${contact.name} — no wallet movement linked.`
          : `Changes cascade atomically to the linked wallet movement for ${contact.name}.`
      }
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleDelete}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 text-xs font-semibold text-[var(--status-rose-fg)] hover:brightness-95 disabled:opacity-50"
          >
            <TrashIcon className="h-3.5 w-3.5" />
            <span>Delete</span>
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
      <form id={formId} onSubmit={handleSave} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <AmountInput
            id={`${formId}-amount`}
            name="amount"
            label="Amount"
            value={amountText}
            allowZero={false}
            disabled={busy}
            onChange={setAmountText}
          />
          <div className="space-y-1.5">
            <label
              htmlFor={`${formId}-date`}
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Date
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

        {!isOldDue ? (
          <div className="space-y-1.5">
            <WalletPicker
              id={`${formId}-wallet`}
              name="walletId"
              label={entry.eventType === 'new_with_wallet' ? 'Wallet (On-Budget)' : 'Wallet'}
              wallets={wallets}
              filter={walletFilter}
              value={walletId}
              disabled={busy}
              {...(includeWalletIds !== undefined ? { includeWalletIds } : {})}
              onChange={setWalletId}
            />
            {entry.eventType === 'new_with_wallet' ? (
              <OnBudgetDebtWalletNote />
            ) : (
              <RepaymentImpactPreview
                direction={contact.direction}
                wallet={selectedWallet}
                includeDirectRepaymentsInMonthlySavings={
                  preferences?.includeDirectRepaymentsInMonthlySavings ?? false
                }
              />
            )}
          </div>
        ) : (
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-2 text-xs text-[var(--text-muted)]">
            Old / Existing Due — no wallet impact.
          </div>
        )}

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
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
          />
        </div>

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

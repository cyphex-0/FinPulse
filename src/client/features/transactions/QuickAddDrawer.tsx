import { useMemo, useRef, useState } from 'react';
import { DEFAULT_NECESSITY, DEFAULT_PRESET_AMOUNTS_PAISA } from '../../../shared/constants';
import { tryParseTakaToPaisa, type Paisa } from '../../../shared/money';
import type { Category, Transaction, TransactionSplit, Wallet } from '../../../shared/schema';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { DrawerFrame } from '../../components/DrawerFrame';
import { InfoIcon, SplitIcon, TrashIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { SubCategoryPicker } from '../../components/SubCategoryPicker';
import { WalletPicker } from '../../components/WalletPicker';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import type { OpenQuickAddExpenseOptions } from './quick-add-context';
import { SplitEditor, type SplitDraftLine } from './SplitEditor';
import { TagInput } from './TagInput';
import {
  accumulatePresetAmountInput,
  computeSplitRemainingPaisa,
  createExpenseTransaction,
  resolveDefaultExpenseWallet,
  restoreDeletedTransaction,
  softDeleteTransactionWithLinks,
  updatePresetAmounts,
  updateTransaction,
  type Necessity,
  type SplitLineInput,
} from './transaction-service';
import { useDebtEntries } from '../../hooks/useFinPulseData';
import { OffBudgetIncomeNotice } from '../income/OffBudgetIncomeNotice';
import { useTransactionLinkCallbacks } from './transaction-hooks';
import { useUndoToast } from './undo-toast-context';

export interface QuickAddFormState {
  amountText: string;
  walletId: string;
  subCategoryId: string;
  date: string;
  necessity: Necessity;
  tags: string[];
  note: string;
  isSplit: boolean;
  splitLines: SplitDraftLine[];
}

function PresetChipsBar({
  presetsPaisa,
  currentAmountText,
  disabled,
  onApplyPreset,
  onSavedPresets,
}: {
  presetsPaisa: readonly Paisa[];
  currentAmountText: string;
  disabled: boolean;
  onApplyPreset: (nextAmountText: string) => void;
  onSavedPresets: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const openEditor = () => {
    setDraftText(presetsPaisa.map((p) => formatPaisaForInput(p)).join(', '));
    setSaveError(null);
    setEditing(true);
  };

  const handleSavePresets = () => {
    setSaveError(null);
    const parts = draftText
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (parts.length === 0) {
      setSaveError('Enter at least one positive amount (e.g. 20, 30, 50, 100).');
      return;
    }
    const parsed: Paisa[] = [];
    for (const part of parts) {
      const res = tryParseTakaToPaisa(part);
      if (!res.ok || res.paisa <= 0) {
        setSaveError(`Invalid preset "${part}". Use positive Taka numbers separated by commas.`);
        return;
      }
      parsed.push(res.paisa);
    }
    setSaving(true);
    void updatePresetAmounts(getDefaultSyncOutbox(), getAppDb(), parsed)
      .then(() => {
        setEditing(false);
        onSavedPresets();
      })
      .catch((err: unknown) => {
        setSaveError(err instanceof Error ? err.message : 'Unable to save presets.');
      })
      .finally(() => {
        setSaving(false);
      });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {presetsPaisa.map((preset) => (
          <button
            key={preset}
            type="button"
            disabled={disabled}
            onClick={() => {
              onApplyPreset(accumulatePresetAmountInput(currentAmountText, preset));
            }}
            className="inline-flex min-h-[36px] items-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-semibold text-[var(--text-primary)] tabular-nums transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-soft-fg)] disabled:opacity-50"
          >
            +<MoneyAmount paisa={preset} />
          </button>
        ))}
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            if (editing) {
              setEditing(false);
            } else {
              openEditor();
            }
          }}
          className="ml-auto h-8 rounded-md px-2 text-xs font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
        >
          {editing ? 'Cancel' : 'Edit chips'}
        </button>
      </div>

      {editing ? (
        <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3">
          <label
            htmlFor="quick-add-preset-editor"
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Preset Amounts (comma-separated Taka)
          </label>
          <div className="flex items-center gap-2">
            <input
              id="quick-add-preset-editor"
              name="presetAmounts"
              type="text"
              autoComplete="off"
              inputMode="decimal"
              value={draftText}
              onChange={(event) => {
                setDraftText(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  handleSavePresets();
                }
              }}
              placeholder="20, 30, 50, 100…"
              className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)] tabular-nums"
            />
            <button
              type="button"
              disabled={saving}
              onClick={handleSavePresets}
              className="h-9 shrink-0 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
          {saveError !== null ? (
            <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
              {saveError}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function QuickAddFormBody({
  formId,
  role,
  walletFilter,
  wallets,
  categories,
  tagSuggestions,
  presetsPaisa,
  includeWalletIds,
  includeCategoryIds,
  initialState,
  busy,
  submitError,
  showPresets,
  allowSplit,
  renderWalletHelper,
  onSubmit,
}: {
  formId: string;
  role: 'expense' | 'income';
  walletFilter: 'on_budget' | 'all';
  wallets: readonly Wallet[];
  categories: readonly Category[];
  tagSuggestions: readonly string[];
  presetsPaisa: readonly Paisa[];
  includeWalletIds?: readonly string[];
  includeCategoryIds?: readonly string[];
  initialState: QuickAddFormState;
  busy: boolean;
  submitError: string | null;
  showPresets: boolean;
  allowSplit: boolean;
  renderWalletHelper?: (selectedWallet: Wallet | undefined) => React.ReactNode;
  onSubmit: (state: QuickAddFormState, totalPaisa: Paisa, splitLines: SplitLineInput[]) => void;
}) {
  const [form, setForm] = useState<QuickAddFormState>(initialState);
  const [validationError, setValidationError] = useState<string | null>(null);
  const selectedWallet = wallets.find((w) => w.id === form.walletId);

  const parsedTotal =
    form.amountText.trim().length > 0
      ? parseAmountInputText(form.amountText, { allowZero: false })
      : { paisa: null, error: null, isExpression: false };

  const handleToggleSplit = () => {
    setValidationError(null);
    if (!form.isSplit) {
      const firstSub = form.subCategoryId;
      const otherSub =
        categories.find(
          (c) =>
            c.deletedAt === null &&
            !c.isArchived &&
            c.parentId !== null &&
            c.role === role &&
            c.id !== firstSub,
        )?.id ?? firstSub;
      setForm((prev) => ({
        ...prev,
        isSplit: true,
        splitLines: [
          {
            key: crypto.randomUUID(),
            subCategoryId: firstSub,
            amountText: prev.amountText,
            necessity: prev.necessity,
            tags: [...prev.tags],
            note: '',
          },
          {
            key: crypto.randomUUID(),
            subCategoryId: otherSub,
            amountText: '',
            necessity: DEFAULT_NECESSITY,
            tags: [],
            note: '',
          },
        ],
      }));
    } else if (form.splitLines[0] !== undefined) {
      const first = form.splitLines[0];
      setForm((prev) => ({
        ...prev,
        isSplit: false,
        subCategoryId: first.subCategoryId || prev.subCategoryId,
        necessity: first.necessity,
        tags: first.tags.length > 0 ? first.tags : prev.tags,
      }));
    } else {
      setForm((prev) => ({ ...prev, isSplit: false }));
    }
  };

  const handleFormSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError(null);

    if (form.walletId.trim().length === 0) {
      setValidationError('Select a wallet.');
      return;
    }

    const totalCheck = parseAmountInputText(form.amountText, { allowZero: false });
    if (totalCheck.error !== null || totalCheck.paisa === null) {
      setValidationError(totalCheck.error ?? 'Enter a valid amount greater than 0.');
      return;
    }

    if (form.isSplit) {
      if (form.splitLines.length < 2) {
        setValidationError('Split transactions require at least 2 lines.');
        return;
      }
      const parsedLines: SplitLineInput[] = [];
      for (let i = 0; i < form.splitLines.length; i += 1) {
        const line = form.splitLines[i];
        if (line === undefined) continue;
        if (line.subCategoryId.trim().length === 0) {
          setValidationError(`Select a sub-category for split line ${String(i + 1)}.`);
          return;
        }
        const amtCheck = parseAmountInputText(line.amountText, { allowZero: false });
        if (amtCheck.error !== null || amtCheck.paisa === null) {
          setValidationError(
            `Split line ${String(i + 1)}: ${amtCheck.error ?? 'Enter a positive amount.'}`,
          );
          return;
        }
        parsedLines.push({
          ...(line.id !== undefined ? { id: line.id } : {}),
          subCategoryId: line.subCategoryId,
          amountPaisa: amtCheck.paisa,
          necessity: line.necessity,
          tags: line.tags,
          note: line.note || null,
        });
      }
      const remaining = computeSplitRemainingPaisa(totalCheck.paisa, parsedLines);
      if (remaining !== 0) {
        setValidationError('Remaining amount must be ৳0 before saving a split receipt.');
        return;
      }
      onSubmit(form, totalCheck.paisa, parsedLines);
      return;
    }

    if (form.subCategoryId.trim().length === 0) {
      setValidationError('Select a sub-category.');
      return;
    }
    onSubmit(form, totalCheck.paisa, []);
  };

  return (
    <form id={formId} onSubmit={handleFormSubmit} className="space-y-4">
      <div className="space-y-2.5">
        <AmountInput
          id={`${formId}-amount`}
          name="amount"
          label="Amount"
          value={form.amountText}
          allowZero={false}
          disabled={busy}
          placeholder="e.g. 20+35+15…"
          helperText="Supports safe math (+, -, *, /, parentheses) with zero eval."
          onChange={(amountText) => {
            setForm((prev) => ({ ...prev, amountText }));
          }}
        />
        {showPresets ? (
          <PresetChipsBar
            presetsPaisa={presetsPaisa}
            currentAmountText={form.amountText}
            disabled={busy}
            onApplyPreset={(nextAmountText) => {
              setForm((prev) => ({ ...prev, amountText: nextAmountText }));
            }}
            onSavedPresets={() => {
              // Live query inside PreferencesProvider refreshes chips automatically.
            }}
          />
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <WalletPicker
          id={`${formId}-wallet`}
          name="walletId"
          label={role === 'expense' ? 'Wallet (On-Budget)' : 'Destination Wallet'}
          wallets={wallets}
          filter={walletFilter}
          value={form.walletId}
          disabled={busy}
          {...(includeWalletIds !== undefined ? { includeWalletIds } : {})}
          onChange={(walletId) => {
            setForm((prev) => ({ ...prev, walletId }));
          }}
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
            value={form.date}
            onChange={(event) => {
              setForm((prev) => ({ ...prev, date: event.target.value }));
            }}
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums transition-colors hover:border-[var(--text-muted)] disabled:opacity-50"
          />
        </div>
      </div>

      {renderWalletHelper !== undefined ? renderWalletHelper(selectedWallet) : null}

      {allowSplit ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <SplitIcon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
              Split Receipt Across Categories
            </span>
          </div>
          <button
            type="button"
            disabled={busy}
            aria-pressed={form.isSplit}
            onClick={handleToggleSplit}
            className={`h-8 shrink-0 rounded-lg border px-3 text-xs font-semibold transition-colors ${
              form.isSplit
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                : 'border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            {form.isSplit ? 'Split On' : 'Split'}
          </button>
        </div>
      ) : null}

      {form.isSplit ? (
        <SplitEditor
          idPrefix={`${formId}-split`}
          totalPaisa={parsedTotal.paisa}
          lines={form.splitLines}
          categories={categories}
          role={role}
          tagSuggestions={tagSuggestions}
          disabled={busy}
          {...(includeCategoryIds !== undefined ? { includeCategoryIds } : {})}
          onChangeLines={(splitLines) => {
            setForm((prev) => ({ ...prev, splitLines }));
          }}
          onCollapseToSingle={(remainingLine) => {
            setForm((prev) => ({
              ...prev,
              isSplit: false,
              subCategoryId: remainingLine.subCategoryId || prev.subCategoryId,
              necessity: remainingLine.necessity,
              tags: remainingLine.tags.length > 0 ? remainingLine.tags : prev.tags,
              note: prev.note.length > 0 ? prev.note : remainingLine.note,
            }));
          }}
        />
      ) : (
        <>
          <SubCategoryPicker
            id={`${formId}-subcategory`}
            name="subCategoryId"
            label="Sub-Category"
            categories={categories}
            role={role}
            value={form.subCategoryId}
            disabled={busy}
            {...(includeCategoryIds !== undefined ? { includeCategoryIds } : {})}
            onChange={(subCategoryId) => {
              setForm((prev) => ({ ...prev, subCategoryId }));
            }}
          />

          {role === 'expense' ? (
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-[var(--text-secondary)]">
                Classification
              </span>
              <div
                role="radiogroup"
                aria-label="Expense necessity"
                className="grid grid-cols-2 gap-2"
              >
                {(
                  [
                    { id: 'essential', label: 'Essential' },
                    { id: 'want', label: 'Want' },
                  ] as const
                ).map((option) => {
                  const selected = form.necessity === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={busy}
                      onClick={() => {
                        setForm((prev) => ({ ...prev, necessity: option.id }));
                      }}
                      className={`min-h-[44px] rounded-lg border px-3 text-sm font-semibold transition-colors ${
                        selected
                          ? option.id === 'essential'
                            ? 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
                            : 'border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] text-[var(--status-amber-fg)]'
                          : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </>
      )}

      <div className="space-y-1.5">
        <label
          htmlFor={`${formId}-note`}
          className="block text-xs font-medium text-[var(--text-secondary)]"
        >
          {form.isSplit ? 'Receipt Note (optional)' : 'Note (optional)'}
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
          placeholder={form.isSplit ? 'e.g. Supermarket receipt…' : 'e.g. Rickshaw to varsity…'}
          className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70 disabled:opacity-50"
        />
      </div>

      <TagInput
        id={`${formId}-tags`}
        name="tags"
        label={form.isSplit ? 'Receipt Tags (optional)' : 'Tags (optional)'}
        tags={form.tags}
        suggestions={tagSuggestions}
        disabled={busy}
        onChange={(tags) => {
          setForm((prev) => ({ ...prev, tags }));
        }}
      />

      {validationError !== null || submitError !== null ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
        >
          {validationError ?? submitError}
        </p>
      ) : null}
    </form>
  );
}

export function CreateExpenseDrawer({
  wallets,
  categories,
  tagSuggestions,
  preset,
  onClose,
}: {
  wallets: readonly Wallet[];
  categories: readonly Category[];
  tagSuggestions: readonly string[];
  preset?: OpenQuickAddExpenseOptions;
  onClose: () => void;
}) {
  const { preferences, todayLocalDate } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const defaultWallet = resolveDefaultExpenseWallet(wallets);
  const activeExpenseSubs = useMemo(
    () =>
      categories
        .filter(
          (c) =>
            c.deletedAt === null && !c.isArchived && c.parentId !== null && c.role === 'expense',
        )
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [categories],
  );
  const defaultSubId = preset?.subCategoryId ?? activeExpenseSubs[0]?.id ?? '';
  const presetsPaisa =
    preferences !== null && preferences.presetAmountsPaisa.length > 0
      ? preferences.presetAmountsPaisa
      : DEFAULT_PRESET_AMOUNTS_PAISA;

  const canLog = defaultWallet !== null && activeExpenseSubs.length > 0;
  const formId = 'create-expense-form';

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="New Expense"
      description="Fast daily logging with calculator, presets, tags, and splits."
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
            {busy ? 'Saving…' : 'Save Expense'}
          </button>
        </div>
      }
    >
      {canLog ? (
        <QuickAddFormBody
          formId={formId}
          role="expense"
          walletFilter="on_budget"
          wallets={wallets}
          categories={categories}
          tagSuggestions={tagSuggestions}
          presetsPaisa={presetsPaisa}
          busy={busy}
          submitError={error}
          showPresets
          allowSplit
          initialState={{
            amountText: '',
            walletId: preset?.walletId ?? defaultWallet.id,
            subCategoryId: defaultSubId,
            date: preset?.date ?? todayLocalDate,
            necessity: DEFAULT_NECESSITY,
            tags: [],
            note: '',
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
            void createExpenseTransaction(getDefaultSyncOutbox(), getAppDb(), {
              walletId: state.walletId,
              totalAmountPaisa: totalPaisa,
              date: state.date,
              subCategoryId: state.isSplit ? null : state.subCategoryId,
              necessity: state.necessity,
              tags: state.tags,
              note: state.note || null,
              isSplit: state.isSplit,
              splits: splitLines,
            })
              .then(() => {
                onClose();
              })
              .catch((err: unknown) => {
                setError(err instanceof Error ? err.message : 'Unable to save expense.');
              })
              .finally(() => {
                submittingRef.current = false;
                setBusy(false);
              });
          }}
        />
      ) : (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 text-sm text-[var(--text-secondary)]">
          Add at least one active On-Budget wallet and expense sub-category before logging expenses.
        </div>
      )}
    </DrawerFrame>
  );
}

function BalanceAdjustmentEditBody({
  tx,
  wallets,
  onClose,
}: {
  tx: Transaction;
  wallets: readonly Wallet[];
  onClose: () => void;
}) {
  const { showUndoToast } = useUndoToast();
  const [amountText, setAmountText] = useState(formatPaisaForInput(tx.totalAmountPaisa));
  const [date, setDate] = useState(tx.date);
  const [note, setNote] = useState(tx.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const walletName = wallets.find((w) => w.id === tx.walletId)?.name ?? 'Wallet';
  const formId = 'edit-adjustment-form';

  const handleSave = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    const parsed = parseAmountInputText(amountText, { allowNegative: true, allowZero: false });
    if (parsed.error !== null || parsed.paisa === null) {
      setError(parsed.error ?? 'Enter a non-zero signed delta.');
      return;
    }
    setBusy(true);
    void updateTransaction(getDefaultSyncOutbox(), getAppDb(), {
      id: tx.id,
      walletId: tx.walletId,
      totalAmountPaisa: parsed.paisa,
      date,
      note: note || null,
    })
      .then(() => {
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to update adjustment.');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const handleDelete = () => {
    setBusy(true);
    void softDeleteTransactionWithLinks(getDefaultSyncOutbox(), getAppDb(), tx.id)
      .then((payload) => {
        if (payload !== null) {
          showUndoToast({
            message: payload.label,
            onUndo: async () => {
              await restoreDeletedTransaction(getDefaultSyncOutbox(), getAppDb(), payload);
            },
          });
        }
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to delete adjustment.');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="Edit Balance Adjustment"
      description={`Reconciliation delta for ${walletName} — excluded from Income/Expense.`}
      footer={
        <div className="flex items-center justify-between gap-2">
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
              className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {busy ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSave} className="space-y-4">
        <AmountInput
          id={`${formId}-amount`}
          name="amount"
          label="Signed Adjustment Delta"
          value={amountText}
          allowNegative
          allowZero={false}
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
            value={date}
            onChange={(event) => {
              setDate(event.target.value);
            }}
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums"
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
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
            }}
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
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

export function EditTransactionDrawer({
  transactionId,
  wallets,
  categories,
  transactions,
  splits,
  tagSuggestions,
  onClose,
}: {
  transactionId: string;
  wallets: readonly Wallet[];
  categories: readonly Category[];
  transactions: readonly Transaction[];
  splits: readonly TransactionSplit[];
  tagSuggestions: readonly string[];
  onClose: () => void;
}) {
  const { preferences } = usePreferences();
  const { showUndoToast } = useUndoToast();
  const { data: debtEntries } = useDebtEntries();
  const { onInspectLinkedDebt, onInspectLinkedTuition, onInspectLinkedRecurring } =
    useTransactionLinkCallbacks();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  const tx = transactions.find((t) => t.id === transactionId && t.deletedAt === null);
  const txSplits = useMemo(
    () => splits.filter((s) => s.transactionId === transactionId && s.deletedAt === null),
    [splits, transactionId],
  );

  if (tx === undefined) {
    return (
      <DrawerFrame open onClose={onClose} title="Edit Transaction">
        <p className="text-sm text-[var(--text-secondary)]">
          This transaction is no longer available.
        </p>
      </DrawerFrame>
    );
  }

  if (tx.kind === 'balance_adjustment') {
    return <BalanceAdjustmentEditBody tx={tx} wallets={wallets} onClose={onClose} />;
  }

  if (tx.kind === 'debt_movement') {
    const linkedDebt =
      tx.sourceDebtEntryId !== null
        ? debtEntries.find((d) => d.id === tx.sourceDebtEntryId)
        : undefined;
    const canJump =
      linkedDebt !== undefined &&
      tx.sourceDebtEntryId !== null &&
      onInspectLinkedDebt !== undefined;
    return (
      <DrawerFrame
        open
        onClose={onClose}
        title="Debt Movement"
        description="Cashflow-isolated loan or repayment entry."
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {canJump ? (
              <button
                type="button"
                onClick={() => {
                  const debtId = tx.sourceDebtEntryId;
                  if (debtId !== null) {
                    onClose();
                    onInspectLinkedDebt(linkedDebt.contactId, debtId);
                  }
                }}
                className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
              >
                Open Contact Ledger
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)]"
            >
              Close
            </button>
          </div>
        }
      >
        <div className="flex items-start gap-2.5 rounded-xl border border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] p-4 text-xs leading-relaxed text-[var(--status-slate-fg)]">
          <InfoIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Debt movements are edited inside the Receivables &amp; Payables ledger so contact
            balances and linked wallet entries stay strictly synchronized.
          </p>
        </div>
        <div className="mt-4 flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-3 text-sm">
          <span className="text-[var(--text-secondary)]">{tx.note ?? 'Debt entry'}</span>
          <MoneyAmount paisa={tx.totalAmountPaisa} className="font-semibold" />
        </div>
      </DrawerFrame>
    );
  }

  const role: 'expense' | 'income' = tx.kind === 'income' ? 'income' : 'expense';
  const isOffBudgetCharge =
    role === 'expense' && wallets.find((w) => w.id === tx.walletId)?.isOnBudget === false;
  const includeWalletIds = [tx.walletId];
  const includeCategoryIds = [
    ...(tx.subCategoryId !== null ? [tx.subCategoryId] : []),
    ...txSplits.map((s) => s.subCategoryId),
  ];
  const presetsPaisa =
    preferences !== null && preferences.presetAmountsPaisa.length > 0
      ? preferences.presetAmountsPaisa
      : DEFAULT_PRESET_AMOUNTS_PAISA;

  const formId = 'edit-transaction-form';

  const handleDelete = () => {
    setBusy(true);
    setError(null);
    void softDeleteTransactionWithLinks(getDefaultSyncOutbox(), getAppDb(), tx.id)
      .then((payload) => {
        if (payload !== null) {
          showUndoToast({
            message: payload.label,
            onUndo: async () => {
              await restoreDeletedTransaction(getDefaultSyncOutbox(), getAppDb(), payload);
            },
          });
        }
        onClose();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to delete transaction.');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title={role === 'income' ? 'Edit Income' : tx.isSplit ? 'Edit Split Receipt' : 'Edit Expense'}
      description="Changes update rollovers, limits, and analytics immediately."
      size="lg"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleDelete}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 text-xs font-semibold text-[var(--status-rose-fg)] transition-colors hover:brightness-95 disabled:opacity-50"
          >
            <TrashIcon className="h-3.5 w-3.5" />
            <span>Delete</span>
          </button>
          <div className="flex items-center gap-2">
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
              disabled={busy}
              className="h-10 rounded-lg bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {busy ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </div>
      }
    >
      {tx.tuitionStudentId !== null ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] px-3.5 py-2.5 text-xs text-[var(--status-emerald-fg)]">
          <p className="min-w-0 flex-1">
            Linked tuition payment — editing or deleting this entry automatically recomputes the
            student’s PAID / PARTIAL / UNPAID status.
          </p>
          {onInspectLinkedTuition !== undefined ? (
            <button
              type="button"
              onClick={() => {
                const sid = tx.tuitionStudentId;
                if (sid !== null) {
                  onClose();
                  onInspectLinkedTuition(sid);
                }
              }}
              className="shrink-0 font-semibold underline"
            >
              View Student
            </button>
          ) : null}
        </div>
      ) : null}

      {tx.recurringRuleId !== null ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] px-3.5 py-2.5 text-xs text-[var(--status-slate-fg)]">
          <p className="min-w-0 flex-1">
            Linked recurring bill (cycle {tx.recurringCycleKey ?? '—'}) — editing keeps the cycle
            amount synced; deleting skips auto-deduct cycles or reopens manual reserves.
          </p>
          {onInspectLinkedRecurring !== undefined ? (
            <button
              type="button"
              onClick={() => {
                const rid = tx.recurringRuleId;
                if (rid !== null) {
                  onClose();
                  onInspectLinkedRecurring(rid);
                }
              }}
              className="shrink-0 font-semibold underline"
            >
              View Rule
            </button>
          ) : null}
        </div>
      ) : null}

      <QuickAddFormBody
        formId={formId}
        role={role}
        walletFilter={role === 'income' || isOffBudgetCharge ? 'all' : 'on_budget'}
        wallets={wallets}
        categories={categories}
        tagSuggestions={tagSuggestions}
        presetsPaisa={presetsPaisa}
        includeWalletIds={includeWalletIds}
        includeCategoryIds={includeCategoryIds}
        busy={busy}
        submitError={error}
        showPresets={role === 'expense'}
        allowSplit
        {...(role === 'income'
          ? {
              renderWalletHelper: (selectedWallet: Wallet | undefined) => (
                <OffBudgetIncomeNotice wallet={selectedWallet} />
              ),
            }
          : {})}
        initialState={{
          amountText: formatPaisaForInput(tx.totalAmountPaisa),
          walletId: tx.walletId,
          subCategoryId: tx.subCategoryId ?? txSplits[0]?.subCategoryId ?? '',
          date: tx.date,
          necessity: tx.necessity,
          tags: [...tx.tags],
          note: tx.note ?? '',
          isSplit: tx.isSplit,
          splitLines: txSplits.map((s) => ({
            key: s.id,
            id: s.id,
            subCategoryId: s.subCategoryId,
            amountText: formatPaisaForInput(s.amountPaisa),
            necessity: s.necessity,
            tags: [...s.tags],
            note: s.note ?? '',
          })),
        }}
        onSubmit={(state, totalPaisa, splitLines) => {
          if (submittingRef.current) {
            return;
          }
          submittingRef.current = true;
          setBusy(true);
          setError(null);
          void updateTransaction(getDefaultSyncOutbox(), getAppDb(), {
            id: tx.id,
            walletId: state.walletId,
            totalAmountPaisa: totalPaisa,
            date: state.date,
            subCategoryId: state.isSplit ? null : state.subCategoryId,
            necessity: state.necessity,
            tags: state.tags,
            note: state.note || null,
            isSplit: state.isSplit,
            splits: splitLines,
            allowOffBudgetWallet: isOffBudgetCharge,
          })
            .then(() => {
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to save changes.');
            })
            .finally(() => {
              submittingRef.current = false;
              setBusy(false);
            });
        }}
      />
    </DrawerFrame>
  );
}

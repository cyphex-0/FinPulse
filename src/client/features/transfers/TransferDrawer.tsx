import { useMemo, useState } from 'react';
import { computeNetWorth } from '../../../shared/accounting/ledger-and-balances';
import type { AccountingSnapshot } from '../../../shared/accounting/types';
import type { Paisa } from '../../../shared/money';
import type { Category, Transaction, Wallet } from '../../../shared/schema';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DrawerFrame } from '../../components/DrawerFrame';
import { ArrowLeftRightIcon, InfoIcon, TrashIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { SubCategoryPicker } from '../../components/SubCategoryPicker';
import { WalletPicker } from '../../components/WalletPicker';
import { usePreferences } from '../../preferences/preferences-context';
import { usePrivacyMask } from '../../privacy/privacy-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { getSelectableWallets } from '../wallets/wallet-service';
import type { OpenTransferOptions } from './transfer-context';
import {
  computeTransferImpactPreview,
  createTransferWithOptionalFee,
  findDefaultFeeSubCategory,
  getLinkedFeeTransactions,
  restoreTransferWithFeeCascade,
  softDeleteTransferWithFeeCascade,
  updateTransferWithOptionalFee,
} from './transfer-service';
import { useUndoToast } from '../transactions/undo-toast-context';

function ImpactDeltaText({ paisa, suffix }: { paisa: Paisa; suffix?: string }) {
  const {
    state: { isMasked },
  } = usePrivacyMask();

  if (paisa === 0) {
    return <span className="text-xs font-medium text-[var(--text-muted)]">Unchanged</span>;
  }
  if (isMasked) {
    return (
      <MoneyAmount paisa={paisa} className="text-xs font-semibold text-[var(--text-primary)]" />
    );
  }
  const colorClass = paisa > 0 ? 'text-[var(--status-emerald-fg)]' : 'text-[var(--status-rose-fg)]';
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-semibold tabular-nums ${colorClass}`}
    >
      <span>
        {paisa > 0 ? '+' : ''}
        <MoneyAmount paisa={paisa} />
      </span>
      {suffix !== undefined ? (
        <span className="font-normal text-[var(--text-muted)]">{suffix}</span>
      ) : null}
    </span>
  );
}

interface TransferFormState {
  sourceWalletId: string;
  targetWalletId: string;
  amountText: string;
  date: string;
  note: string;
  hasFee: boolean;
  feeAmountText: string;
  feeWalletId: string;
  feeWalletManuallyPicked: boolean;
  feeSubCategoryId: string;
}

function buildWalletBalancesMap(
  wallets: readonly Wallet[],
  transactions: readonly Transaction[],
  asOfDate: string,
): Map<string, Paisa> {
  const snapshot: AccountingSnapshot = {
    wallets,
    categories: [],
    transactions,
    transactionSplits: [],
    recurringRules: [],
    recurringOccurrences: [],
    tuitionStudents: [],
    contacts: [],
    debtEntries: [],
    monthlyGoals: [],
    savingsGoals: [],
    categoryReallocations: [],
  };
  const nw = computeNetWorth(snapshot, { kind: 'date', localDate: asOfDate });
  return new Map(nw.walletBalances.map((wb) => [wb.walletId, wb.balancePaisa]));
}

function TransferFormBody({
  wallets,
  categories,
  transactions,
  initialState,
  includeWalletIds,
  includeCategoryIds,
  formId,
  submitError,
  onSubmit,
}: {
  wallets: readonly Wallet[];
  categories: readonly Category[];
  transactions: readonly Transaction[];
  initialState: TransferFormState;
  includeWalletIds?: readonly string[];
  includeCategoryIds?: readonly string[];
  formId: string;
  submitError: string | null;
  onSubmit: (state: TransferFormState, parsedAmount: Paisa, parsedFee: Paisa) => void;
}) {
  const [form, setForm] = useState<TransferFormState>(initialState);
  const [validationError, setValidationError] = useState<string | null>(null);

  const balancesMap = useMemo(
    () => buildWalletBalancesMap(wallets, transactions, form.date),
    [wallets, transactions, form.date],
  );

  const walletById = useMemo(() => new Map(wallets.map((w) => [w.id, w])), [wallets]);
  const sourceWallet = walletById.get(form.sourceWalletId);
  const targetWallet = walletById.get(form.targetWalletId);
  const effectiveFeeWalletId = form.feeWalletManuallyPicked
    ? form.feeWalletId
    : form.sourceWalletId;
  const feeWallet = walletById.get(effectiveFeeWalletId) ?? sourceWallet;

  const parsedAmount = parseAmountInputText(form.amountText, {
    allowEmpty: true,
    allowZero: false,
  });
  const parsedFee = form.hasFee
    ? parseAmountInputText(form.feeAmountText, { allowEmpty: true, allowZero: true })
    : { paisa: 0, error: null, isExpression: false };

  const preview =
    sourceWallet !== undefined && targetWallet !== undefined && sourceWallet.id !== targetWallet.id
      ? computeTransferImpactPreview({
          sourceWallet,
          targetWallet,
          amountPaisa: parsedAmount.paisa ?? 0,
          feeAmountPaisa: parsedFee.paisa ?? 0,
          ...(feeWallet !== undefined ? { feeWallet } : {}),
        })
      : null;

  const sameWalletError =
    form.sourceWalletId.length > 0 &&
    form.targetWalletId.length > 0 &&
    form.sourceWalletId === form.targetWalletId
      ? 'Source and target wallets must be different.'
      : null;

  const handleSwap = () => {
    setForm((prev) => ({
      ...prev,
      sourceWalletId: prev.targetWalletId,
      targetWalletId: prev.sourceWalletId,
      feeWalletId: prev.feeWalletManuallyPicked ? prev.feeWalletId : prev.targetWalletId,
    }));
  };

  const handleFormSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError(null);

    if (!sourceWallet || !targetWallet) {
      setValidationError('Select both source and target wallets.');
      return;
    }
    if (sourceWallet.id === targetWallet.id) {
      setValidationError('Source and target wallets must be different.');
      return;
    }
    const amtCheck = parseAmountInputText(form.amountText, { allowZero: false });
    if (amtCheck.error !== null || amtCheck.paisa === null) {
      setValidationError(amtCheck.error ?? 'Enter a positive transfer amount.');
      return;
    }
    let feePaisa = 0;
    if (form.hasFee && form.feeAmountText.trim().length > 0) {
      const feeCheck = parseAmountInputText(form.feeAmountText, { allowZero: true });
      if (feeCheck.error !== null || feeCheck.paisa === null) {
        setValidationError(feeCheck.error ?? 'Enter a valid transfer fee.');
        return;
      }
      feePaisa = feeCheck.paisa;
      if (feePaisa > 0 && form.feeSubCategoryId.trim().length === 0) {
        setValidationError('Choose an expense sub-category for the transfer fee.');
        return;
      }
    }

    onSubmit({ ...form, feeWalletId: effectiveFeeWalletId }, amtCheck.paisa, feePaisa);
  };

  return (
    <form id={formId} onSubmit={handleFormSubmit} className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
        <WalletPicker
          id={`${formId}-source`}
          name="sourceWalletId"
          label="From Wallet"
          wallets={wallets}
          value={form.sourceWalletId}
          {...(includeWalletIds !== undefined ? { includeWalletIds } : {})}
          balancesByWalletId={balancesMap}
          onChange={(walletId) => {
            setForm((prev) => ({
              ...prev,
              sourceWalletId: walletId,
              feeWalletId: prev.feeWalletManuallyPicked ? prev.feeWalletId : walletId,
            }));
          }}
        />
        <button
          type="button"
          onClick={handleSwap}
          aria-label="Swap source and target wallets"
          title="Swap wallets"
          className="flex h-10 w-full items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] sm:w-10"
        >
          <ArrowLeftRightIcon className="h-4 w-4" />
        </button>
        <WalletPicker
          id={`${formId}-target`}
          name="targetWalletId"
          label="To Wallet"
          wallets={wallets}
          value={form.targetWalletId}
          {...(includeWalletIds !== undefined ? { includeWalletIds } : {})}
          balancesByWalletId={balancesMap}
          error={sameWalletError}
          onChange={(walletId) => {
            setForm((prev) => ({ ...prev, targetWalletId: walletId }));
          }}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <AmountInput
          id={`${formId}-amount`}
          name="amount"
          label="Transfer Amount"
          value={form.amountText}
          allowZero={false}
          placeholder="1000 or 500+500…"
          onChange={(next) => {
            setForm((prev) => ({ ...prev, amountText: next }));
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
            value={form.date}
            onChange={(event) => {
              setForm((prev) => ({ ...prev, date: event.target.value }));
            }}
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums transition-colors hover:border-[var(--text-muted)]"
          />
        </div>
      </div>

      {/* Optional Transfer Fee (defaults to Source Wallet) */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5">
        <label className="flex cursor-pointer items-center justify-between gap-2 text-sm font-medium text-[var(--text-primary)]">
          <span>Include Transfer Fee</span>
          <input
            type="checkbox"
            name="hasFee"
            checked={form.hasFee}
            onChange={(event) => {
              setForm((prev) => ({ ...prev, hasFee: event.target.checked }));
            }}
            className="h-4 w-4 rounded accent-[var(--accent)]"
          />
        </label>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Linked expense recorded under Fees/Charges — edits and deletes cascade with this transfer.
        </p>

        {form.hasFee ? (
          <div className="mt-3 space-y-3 border-t border-[var(--border-subtle)] pt-3">
            <AmountInput
              id={`${formId}-fee-amount`}
              name="feeAmount"
              label="Fee Amount"
              value={form.feeAmountText}
              allowEmpty
              placeholder="18.50…"
              onChange={(next) => {
                setForm((prev) => ({ ...prev, feeAmountText: next }));
              }}
            />
            <WalletPicker
              id={`${formId}-fee-wallet`}
              name="feeWalletId"
              label="Paid From Wallet"
              wallets={wallets}
              value={effectiveFeeWalletId}
              {...(includeWalletIds !== undefined ? { includeWalletIds } : {})}
              onChange={(walletId) => {
                setForm((prev) => ({
                  ...prev,
                  feeWalletId: walletId,
                  feeWalletManuallyPicked: true,
                }));
              }}
            />
            <SubCategoryPicker
              id={`${formId}-fee-category`}
              name="feeSubCategoryId"
              label="Fee Category"
              categories={categories}
              value={form.feeSubCategoryId}
              role="expense"
              {...(includeCategoryIds !== undefined ? { includeCategoryIds } : {})}
              onChange={(subCategoryId) => {
                setForm((prev) => ({ ...prev, feeSubCategoryId: subCategoryId }));
              }}
            />
          </div>
        ) : null}
      </div>

      {/* Live Accounting Impact Preview */}
      {preview !== null ? (
        <div
          aria-live="polite"
          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Live Impact Preview
            </span>
            <span className="rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
              {preview.directionLabel}
            </span>
          </div>

          <dl className="mt-2.5 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--text-secondary)]">On-Budget Total</dt>
              <dd>
                <ImpactDeltaText paisa={preview.onBudgetDeltaPaisa} />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--text-secondary)]">This Month&apos;s Savings</dt>
              <dd>
                <ImpactDeltaText
                  paisa={preview.monthlySavingsDeltaPaisa}
                  {...(preview.monthlySavingsDeltaPaisa < 0 ? { suffix: '(Withdrawal)' } : {})}
                />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--text-secondary)]">Total Wealth</dt>
              <dd>
                <ImpactDeltaText paisa={preview.totalWealthDeltaPaisa} />
              </dd>
            </div>
            {preview.liquidSavingsDeltaPaisa !== 0 || preview.investmentsDeltaPaisa !== 0 ? (
              <>
                <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
                  <dt className="text-[var(--text-muted)]">Liquid Savings</dt>
                  <dd>
                    <ImpactDeltaText paisa={preview.liquidSavingsDeltaPaisa} />
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Investments</dt>
                  <dd>
                    <ImpactDeltaText paisa={preview.investmentsDeltaPaisa} />
                  </dd>
                </div>
              </>
            ) : null}
          </dl>

          {preview.feeImpactsOnBudgetExpense ? (
            <p className="mt-2.5 flex items-start gap-1.5 rounded-lg border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-2.5 py-1.5 text-[11px] text-[var(--status-amber-fg)]">
              <InfoIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Fee is paid from an On-Budget wallet, so it counts in Monthly Expense &amp; Spending
                Limit.
              </span>
            </p>
          ) : preview.feeImpactsMonthlySavings ? (
            <p className="mt-2.5 flex items-start gap-1.5 rounded-lg border border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] px-2.5 py-1.5 text-[11px] text-[var(--status-slate-fg)]">
              <InfoIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Fee is paid from an Off-Budget wallet, so it counts as a Savings/Investment
                withdrawal (excluded from On-Budget Spending Limit).
              </span>
            </p>
          ) : null}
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
          maxLength={200}
          value={form.note}
          onChange={(event) => {
            setForm((prev) => ({ ...prev, note: event.target.value }));
          }}
          placeholder="e.g. Monthly savings deposit…"
          className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70"
        />
      </div>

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

export function CreateTransferDrawer({
  wallets,
  categories,
  transactions,
  preset,
  onClose,
}: {
  wallets: readonly Wallet[];
  categories: readonly Category[];
  transactions: readonly Transaction[];
  preset?: OpenTransferOptions;
  onClose: () => void;
}) {
  const { todayLocalDate } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectable = getSelectableWallets(wallets);
  const defaultSourceId =
    preset?.sourceWalletId ?? selectable.find((w) => w.isDefault)?.id ?? selectable[0]?.id ?? '';
  const defaultTargetId =
    preset?.targetWalletId ?? selectable.find((w) => w.id !== defaultSourceId)?.id ?? '';
  const defaultFeeSub = findDefaultFeeSubCategory(categories);

  const formId = 'create-transfer-form';
  const canTransfer = selectable.length >= 2;

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="Transfer Money"
      description="Move funds between wallets with live savings & wealth impact."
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
            disabled={busy || !canTransfer}
            className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Save Transfer'}
          </button>
        </div>
      }
    >
      {canTransfer ? (
        <TransferFormBody
          wallets={wallets}
          categories={categories}
          transactions={transactions}
          formId={formId}
          submitError={error}
          initialState={{
            sourceWalletId: defaultSourceId,
            targetWalletId: defaultTargetId,
            amountText: '',
            date: todayLocalDate,
            note: '',
            hasFee: false,
            feeAmountText: '',
            feeWalletId: defaultSourceId,
            feeWalletManuallyPicked: false,
            feeSubCategoryId: defaultFeeSub?.id ?? '',
          }}
          onSubmit={(state, amountPaisa, feePaisa) => {
            const source = wallets.find((w) => w.id === state.sourceWalletId);
            const target = wallets.find((w) => w.id === state.targetWalletId);
            if (!source || !target) {
              setError('Selected wallets are no longer available.');
              return;
            }
            const feeWallet = wallets.find((w) => w.id === state.feeWalletId) ?? source;
            setBusy(true);
            setError(null);
            void createTransferWithOptionalFee(getDefaultSyncOutbox(), {
              sourceWallet: source,
              targetWallet: target,
              amountPaisa,
              date: state.date,
              note: state.note || null,
              fee:
                state.hasFee && feePaisa > 0
                  ? {
                      amountPaisa: feePaisa,
                      subCategoryId: state.feeSubCategoryId,
                      wallet: feeWallet,
                    }
                  : null,
            })
              .then(() => {
                onClose();
              })
              .catch((err: unknown) => {
                setError(err instanceof Error ? err.message : 'Unable to save transfer.');
              })
              .finally(() => {
                setBusy(false);
              });
          }}
        />
      ) : (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 text-sm text-[var(--text-secondary)]">
          Create at least two active wallets on the Wallets tab before recording a transfer.
        </div>
      )}
    </DrawerFrame>
  );
}

export function EditTransferDrawer({
  transferId,
  wallets,
  categories,
  transactions,
  onClose,
}: {
  transferId: string;
  wallets: readonly Wallet[];
  categories: readonly Category[];
  transactions: readonly Transaction[];
  onClose: () => void;
}) {
  const { showUndoToast } = useUndoToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const transfer = transactions.find(
    (t) => t.id === transferId && t.kind === 'transfer' && t.deletedAt === null,
  );
  const linkedFees = useMemo(
    () => getLinkedFeeTransactions(transactions, transferId),
    [transactions, transferId],
  );
  const primaryFee = linkedFees[0];
  const defaultFeeSub = findDefaultFeeSubCategory(categories);

  if (!transfer) {
    return (
      <DrawerFrame open onClose={onClose} title="Edit Transfer">
        <p className="text-sm text-[var(--text-secondary)]">
          This transfer is no longer available.
        </p>
      </DrawerFrame>
    );
  }

  const includeWalletIds = [
    transfer.walletId,
    ...(transfer.targetWalletId !== null ? [transfer.targetWalletId] : []),
    ...(primaryFee !== undefined ? [primaryFee.walletId] : []),
  ];
  const includeCategoryIds =
    primaryFee?.subCategoryId !== null && primaryFee?.subCategoryId !== undefined
      ? [primaryFee.subCategoryId]
      : undefined;
  const formId = 'edit-transfer-form';

  return (
    <>
      <DrawerFrame
        open
        onClose={onClose}
        title="Edit Transfer"
        description={
          primaryFee !== undefined
            ? 'Updates or removing the fee cascade automatically to the linked fee entry.'
            : 'Changes update both wallets and savings math immediately.'
        }
        size="lg"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirmDelete(true);
              }}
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
                className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {busy ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </div>
        }
      >
        <TransferFormBody
          wallets={wallets}
          categories={categories}
          transactions={transactions}
          formId={formId}
          includeWalletIds={includeWalletIds}
          {...(includeCategoryIds !== undefined ? { includeCategoryIds } : {})}
          submitError={error}
          initialState={{
            sourceWalletId: transfer.walletId,
            targetWalletId: transfer.targetWalletId ?? '',
            amountText: formatPaisaForInput(transfer.totalAmountPaisa),
            date: transfer.date,
            note: transfer.note ?? '',
            hasFee: primaryFee !== undefined,
            feeAmountText:
              primaryFee !== undefined ? formatPaisaForInput(primaryFee.totalAmountPaisa) : '',
            feeWalletId: primaryFee?.walletId ?? transfer.walletId,
            feeWalletManuallyPicked:
              primaryFee !== undefined && primaryFee.walletId !== transfer.walletId,
            feeSubCategoryId: primaryFee?.subCategoryId ?? defaultFeeSub?.id ?? '',
          }}
          onSubmit={(state, amountPaisa, feePaisa) => {
            const source = wallets.find((w) => w.id === state.sourceWalletId);
            const target = wallets.find((w) => w.id === state.targetWalletId);
            if (!source || !target) {
              setError('Selected wallets are no longer available.');
              return;
            }
            const feeWallet = wallets.find((w) => w.id === state.feeWalletId) ?? source;
            setBusy(true);
            setError(null);
            void updateTransferWithOptionalFee(getDefaultSyncOutbox(), getAppDb(), {
              transferId: transfer.id,
              sourceWallet: source,
              targetWallet: target,
              amountPaisa,
              date: state.date,
              note: state.note || null,
              fee:
                state.hasFee && feePaisa > 0
                  ? {
                      amountPaisa: feePaisa,
                      subCategoryId: state.feeSubCategoryId,
                      wallet: feeWallet,
                    }
                  : null,
            })
              .then(() => {
                onClose();
              })
              .catch((err: unknown) => {
                setError(err instanceof Error ? err.message : 'Unable to update transfer.');
              })
              .finally(() => {
                setBusy(false);
              });
          }}
        />
      </DrawerFrame>

      <ConfirmDialog
        open={confirmDelete}
        title="Delete Transfer?"
        description={
          linkedFees.length > 0
            ? `This will move the transfer and its ${String(linkedFees.length)} linked transfer fee expense${linkedFees.length === 1 ? '' : 's'} to Trash (recoverable for 30 days).`
            : 'This will move the transfer to Trash (recoverable for 30 days).'
        }
        confirmLabel={linkedFees.length > 0 ? 'Delete Transfer & Fee' : 'Delete Transfer'}
        busy={busy}
        onCancel={() => {
          setConfirmDelete(false);
        }}
        onConfirm={() => {
          setBusy(true);
          const feeIds = linkedFees.map((f) => f.id);
          void softDeleteTransferWithFeeCascade(getDefaultSyncOutbox(), getAppDb(), transfer.id)
            .then(() => {
              showUndoToast({
                message: feeIds.length > 0 ? 'Transfer & linked fee deleted' : 'Transfer deleted',
                onUndo: async () => {
                  await restoreTransferWithFeeCascade(
                    getDefaultSyncOutbox(),
                    getAppDb(),
                    transfer.id,
                    feeIds,
                  );
                },
              });
              setConfirmDelete(false);
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to delete transfer.');
              setConfirmDelete(false);
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      />
    </>
  );
}

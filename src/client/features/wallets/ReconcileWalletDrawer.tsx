import { useMemo, useState } from 'react';
import { computeWalletBalances } from '../../../shared/accounting/ledger-and-balances';
import type { AccountingSnapshot } from '../../../shared/accounting/types';
import { subPaisa } from '../../../shared/money';
import type { Transaction, Wallet } from '../../../shared/schema';
import { AmountInput } from '../../components/AmountInput';
import { parseAmountInputText } from '../../components/amount-utils';
import { DrawerFrame } from '../../components/DrawerFrame';
import { MoneyAmount } from '../../components/MoneyAmount';
import { usePreferences } from '../../preferences/preferences-context';
import { usePrivacyMask } from '../../privacy/privacy-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { reconcileWalletBalance } from './wallet-service';

export function ReconcileWalletDrawer({
  wallet,
  wallets,
  transactions,
  onClose,
}: {
  wallet: Wallet;
  wallets: readonly Wallet[];
  transactions: readonly Transaction[];
  onClose: () => void;
}) {
  const { todayLocalDate } = usePreferences();
  const {
    state: { isMasked },
  } = usePrivacyMask();
  // Always anchor reconciliation strictly to `adjustmentDate` (defaults to todayLocalDate,
  // never the top-bar Month Switcher's viewed month) for exact `asOf` date parity!
  const [adjustmentDate, setAdjustmentDate] = useState(todayLocalDate);
  const [countedText, setCountedText] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recordedBalancePaisa = useMemo(() => {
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
    const balances = computeWalletBalances(snapshot, {
      kind: 'date',
      localDate: adjustmentDate,
    });
    return balances.find((b) => b.walletId === wallet.id)?.balancePaisa ?? 0;
  }, [wallets, transactions, adjustmentDate, wallet.id]);

  const parsedCounted = parseAmountInputText(countedText, {
    allowNegative: true,
    allowZero: true,
    allowEmpty: true,
  });
  const deltaPaisa =
    parsedCounted.paisa !== null ? subPaisa(parsedCounted.paisa, recordedBalancePaisa) : null;

  const formId = 'reconcile-wallet-form';
  const canSubmit =
    !busy && parsedCounted.error === null && parsedCounted.paisa !== null && deltaPaisa !== 0;

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="Reconcile Balance"
      description={`Match ${wallet.name} to your actual counted balance.`}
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
            disabled={!canSubmit}
            className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Adjusting…' : 'Create Adjustment'}
          </button>
        </div>
      }
    >
      <form
        id={formId}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (parsedCounted.paisa === null || deltaPaisa === null || deltaPaisa === 0) {
            return;
          }
          setBusy(true);
          setError(null);
          void reconcileWalletBalance(getDefaultSyncOutbox(), getAppDb(), {
            walletId: wallet.id,
            actualCountedPaisa: parsedCounted.paisa,
            adjustmentDate,
            note: note || null,
          })
            .then(() => {
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to reconcile balance.');
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      >
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-[var(--text-muted)]">Recorded on {adjustmentDate}</span>
            <MoneyAmount
              paisa={recordedBalancePaisa}
              className="text-sm font-semibold text-[var(--text-primary)]"
            />
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
            A{' '}
            <strong className="font-medium text-[var(--text-secondary)]">Balance Adjustment</strong>{' '}
            entry corrects the wallet total without affecting Income, Expense, or Spending Limits.
          </p>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor={`${formId}-date`}
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            As-Of / Adjustment Date
          </label>
          <input
            id={`${formId}-date`}
            name="adjustmentDate"
            type="date"
            value={adjustmentDate}
            onChange={(event) => {
              setAdjustmentDate(event.target.value);
            }}
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums"
          />
        </div>

        <AmountInput
          id={`${formId}-counted`}
          name="actualCounted"
          label="Actual Counted Balance"
          value={countedText}
          allowNegative
          allowZero
          placeholder="e.g. 275.50 or 100+150…"
          onChange={setCountedText}
        />

        {deltaPaisa !== null ? (
          <div
            aria-live="polite"
            className={`rounded-xl border px-3.5 py-2.5 text-xs ${
              deltaPaisa === 0
                ? 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
                : 'border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] text-[var(--status-slate-fg)]'
            }`}
          >
            {deltaPaisa === 0 ? (
              <span>Balances match — no adjustment entry needed.</span>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span>Signed adjustment delta</span>
                <span className="font-semibold tabular-nums">
                  {!isMasked && deltaPaisa > 0 ? '+' : ''}
                  <MoneyAmount paisa={deltaPaisa} />
                </span>
              </div>
            )}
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
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
            }}
            placeholder="e.g. Counted wallet cash…"
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70"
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

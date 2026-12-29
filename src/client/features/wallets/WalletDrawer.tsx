import { useState } from 'react';
import type { Paisa } from '../../../shared/money';
import type { Wallet } from '../../../shared/schema';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { DrawerFrame } from '../../components/DrawerFrame';
import { IconColorPicker } from '../../components/IconColorPicker';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { createWallet, updateWallet, type WalletContainerType } from './wallet-service';

interface WalletFormState {
  name: string;
  icon: string;
  color: string;
  isOnBudget: boolean;
  containerType: WalletContainerType;
  isDefault: boolean;
  openingBalanceText: string;
  openingEffectiveDate: string;
}

function WalletFormBody({
  formId,
  initialState,
  disableUnsetDefault,
  submitError,
  onSubmit,
}: {
  formId: string;
  initialState: WalletFormState;
  disableUnsetDefault: boolean;
  submitError: string | null;
  onSubmit: (state: WalletFormState, openingBalancePaisa: Paisa) => void;
}) {
  const [form, setForm] = useState<WalletFormState>(initialState);
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError(null);
    if (form.name.trim().length === 0) {
      setValidationError('Enter a wallet name.');
      return;
    }
    const balCheck = parseAmountInputText(form.openingBalanceText, {
      allowNegative: true,
      allowZero: true,
      allowEmpty: true,
    });
    if (balCheck.error !== null) {
      setValidationError(balCheck.error);
      return;
    }
    const openingPaisa = balCheck.paisa ?? 0;
    const lockedContainer: WalletContainerType = form.isOnBudget
      ? 'spending'
      : form.containerType === 'investment'
        ? 'investment'
        : 'savings';
    onSubmit({ ...form, containerType: lockedContainer }, openingPaisa);
  };

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <label
          htmlFor={`${formId}-name`}
          className="block text-xs font-medium text-[var(--text-secondary)]"
        >
          Wallet Name
        </label>
        <input
          id={`${formId}-name`}
          name="name"
          type="text"
          autoComplete="off"
          maxLength={100}
          value={form.name}
          onChange={(event) => {
            setForm((prev) => ({ ...prev, name: event.target.value }));
          }}
          placeholder="e.g. মানিব্যাগ, bKash, Savings Wallet…"
          className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70"
        />
      </div>

      {/* Budget Classification (strictly locks containerType) */}
      <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5">
        <span className="block text-xs font-semibold text-[var(--text-primary)]">
          Wallet Classification
        </span>
        <div
          role="radiogroup"
          aria-label="Budget classification"
          className="grid grid-cols-2 gap-2"
        >
          <button
            type="button"
            role="radio"
            aria-checked={form.isOnBudget}
            onClick={() => {
              setForm((prev) => ({
                ...prev,
                isOnBudget: true,
                containerType: 'spending',
              }));
            }}
            className={`min-h-[44px] rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
              form.isOnBudget
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                : 'border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <span className="block font-semibold">On-Budget</span>
            <span className="block text-[11px] opacity-85">Spendable cash</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={!form.isOnBudget}
            onClick={() => {
              setForm((prev) => ({
                ...prev,
                isOnBudget: false,
                containerType: prev.containerType === 'investment' ? 'investment' : 'savings',
              }));
            }}
            className={`min-h-[44px] rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
              !form.isOnBudget
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                : 'border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <span className="block font-semibold">Off-Budget</span>
            <span className="block text-[11px] opacity-85">Savings &amp; wealth</span>
          </button>
        </div>

        {form.isOnBudget ? (
          <p className="text-[11px] text-[var(--text-muted)]">
            Container type is locked to <strong>Spending</strong> for On-Budget wallets and included
            in your Home Screen Spendable total.
          </p>
        ) : (
          <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-3">
            <span className="block text-xs font-medium text-[var(--text-secondary)]">
              Off-Budget Container Type
            </span>
            <div
              role="radiogroup"
              aria-label="Off-Budget container type"
              className="grid grid-cols-2 gap-2"
            >
              <button
                type="button"
                role="radio"
                aria-checked={form.containerType === 'savings'}
                onClick={() => {
                  setForm((prev) => ({ ...prev, containerType: 'savings' }));
                }}
                className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  form.containerType === 'savings'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                Liquid Savings
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={form.containerType === 'investment'}
                onClick={() => {
                  setForm((prev) => ({ ...prev, containerType: 'investment' }));
                }}
                className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  form.containerType === 'investment'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                Investments
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Excluded from Home Screen Spendable cash. Emergency Runway &amp; Sinking Funds anchor
              strictly to Liquid Savings.
            </p>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <AmountInput
          id={`${formId}-opening`}
          name="openingBalance"
          label="Opening Balance"
          value={form.openingBalanceText}
          allowNegative
          allowEmpty
          placeholder="0…"
          helperText="Pre-app balance; excluded from Income."
          onChange={(next) => {
            setForm((prev) => ({ ...prev, openingBalanceText: next }));
          }}
        />
        <div className="space-y-1.5">
          <label
            htmlFor={`${formId}-effective-date`}
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Effective Date
          </label>
          <input
            id={`${formId}-effective-date`}
            name="openingEffectiveDate"
            type="date"
            value={form.openingEffectiveDate}
            onChange={(event) => {
              setForm((prev) => ({ ...prev, openingEffectiveDate: event.target.value }));
            }}
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] tabular-nums"
          />
        </div>
      </div>

      <label
        className={`flex items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3 text-xs ${
          disableUnsetDefault ? 'opacity-70' : 'cursor-pointer'
        }`}
      >
        <input
          type="checkbox"
          name="isDefault"
          checked={form.isDefault}
          disabled={disableUnsetDefault}
          onChange={(event) => {
            setForm((prev) => ({ ...prev, isDefault: event.target.checked }));
          }}
          className="mt-0.5 h-4 w-4 rounded accent-[var(--accent)]"
        />
        <span>
          <strong className="block font-semibold text-[var(--text-primary)]">
            Set as Default Wallet
          </strong>
          <span className="text-[var(--text-muted)]">
            {disableUnsetDefault
              ? 'This is your active Default wallet. Mark another wallet as Default to switch.'
              : 'Pre-selected for 1-tap quick logging. Replaces any previous default wallet.'}
          </span>
        </span>
      </label>

      <IconColorPicker
        icon={form.icon}
        color={form.color}
        onIconChange={(icon) => {
          setForm((prev) => ({ ...prev, icon }));
        }}
        onColorChange={(color) => {
          setForm((prev) => ({ ...prev, color }));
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

export function CreateWalletDrawer({
  open,
  defaultEffectiveDate,
  onClose,
}: {
  open: boolean;
  defaultEffectiveDate: string;
  onClose: () => void;
}) {
  const { todayLocalDate } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = 'create-wallet-form';

  if (!open) {
    return null;
  }

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="New Wallet"
      description="Add a cash, mobile wallet, bank, savings, or investment account."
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
            className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Creating…' : 'Create Wallet'}
          </button>
        </div>
      }
    >
      <WalletFormBody
        formId={formId}
        disableUnsetDefault={false}
        submitError={error}
        initialState={{
          name: '',
          icon: 'wallet',
          color: '#10b981',
          isOnBudget: true,
          containerType: 'spending',
          isDefault: false,
          openingBalanceText: '',
          openingEffectiveDate: defaultEffectiveDate || todayLocalDate,
        }}
        onSubmit={(state, openingBalancePaisa) => {
          setBusy(true);
          setError(null);
          void createWallet(getDefaultSyncOutbox(), getAppDb(), {
            name: state.name,
            icon: state.icon,
            color: state.color,
            isOnBudget: state.isOnBudget,
            containerType: state.containerType,
            ...(state.isDefault ? { isDefault: true } : {}),
            openingBalancePaisa,
            openingEffectiveDate: state.openingEffectiveDate,
          })
            .then(() => {
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to create wallet.');
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      />
    </DrawerFrame>
  );
}

export function EditWalletDrawer({ wallet, onClose }: { wallet: Wallet; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = 'edit-wallet-form';

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="Edit Wallet"
      description={`Update settings for ${wallet.name}.`}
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
            className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      }
    >
      <WalletFormBody
        formId={formId}
        disableUnsetDefault={wallet.isDefault}
        submitError={error}
        initialState={{
          name: wallet.name,
          icon: wallet.icon,
          color: wallet.color,
          isOnBudget: wallet.isOnBudget,
          containerType: wallet.isOnBudget
            ? 'spending'
            : wallet.containerType === 'investment'
              ? 'investment'
              : 'savings',
          isDefault: wallet.isDefault,
          openingBalanceText: formatPaisaForInput(wallet.openingBalancePaisa),
          openingEffectiveDate: wallet.openingEffectiveDate,
        }}
        onSubmit={(state, openingBalancePaisa) => {
          setBusy(true);
          setError(null);
          void updateWallet(getDefaultSyncOutbox(), getAppDb(), wallet.id, {
            name: state.name,
            icon: state.icon,
            color: state.color,
            isOnBudget: state.isOnBudget,
            containerType: state.containerType,
            isDefault: state.isDefault,
            openingBalancePaisa,
            openingEffectiveDate: state.openingEffectiveDate,
          })
            .then(() => {
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to update wallet.');
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      />
    </DrawerFrame>
  );
}

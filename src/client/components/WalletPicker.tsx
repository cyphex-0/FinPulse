import type { Paisa } from '../../shared/money';
import type { Wallet } from '../../shared/schema';
import { getSelectableWallets } from '../features/wallets/wallet-service';
import { usePreferences } from '../preferences/preferences-context';
import { usePrivacyMask } from '../privacy/privacy-context';
import { formatMaskedAmount } from '../privacy/privacy-store';

export interface WalletPickerProps {
  id: string;
  name: string;
  label: string;
  wallets: readonly Wallet[];
  value: string;
  onChange: (walletId: string) => void;
  filter?: 'all' | 'on_budget' | 'off_budget';
  includeWalletIds?: readonly string[];
  balancesByWalletId?: ReadonlyMap<string, Paisa>;
  allowEmpty?: boolean;
  emptyLabel?: string;
  disabled?: boolean;
  error?: string | null;
}

/**
 * Reusable Bengali-UTF-8-safe Wallet Picker (exported for Phases 6–9).
 * Excludes archived wallets by default; pass `includeWalletIds` for edit mode.
 * Honors Privacy Mask inside option labels so balances never leak when masked.
 */
export function WalletPicker({
  id,
  name,
  label,
  wallets,
  value,
  onChange,
  filter = 'all',
  includeWalletIds,
  balancesByWalletId,
  allowEmpty = false,
  emptyLabel = 'Select wallet…',
  disabled = false,
  error = null,
}: WalletPickerProps) {
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { formatOptions } = usePreferences();

  const selectable = getSelectableWallets(wallets, {
    filter,
    ...(includeWalletIds !== undefined ? { includeWalletIds } : {}),
  });

  const onBudget = selectable.filter((w) => w.isOnBudget);
  const liquidSavings = selectable.filter((w) => !w.isOnBudget && w.containerType === 'savings');
  const investments = selectable.filter((w) => !w.isOnBudget && w.containerType === 'investment');
  const otherOffBudget = selectable.filter((w) => !w.isOnBudget && w.containerType === 'spending');

  const formatOptionLabel = (wallet: Wallet): string => {
    const suffix = wallet.isArchived ? ' (Archived)' : wallet.isDefault ? ' (Default)' : '';
    const bal = balancesByWalletId?.get(wallet.id);
    if (bal === undefined) {
      return `${wallet.name}${suffix}`;
    }
    return `${wallet.name}${suffix} — ${formatMaskedAmount(bal, isMasked, formatOptions)}`;
  };

  const errorId = `${id}-error`;

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-xs font-medium text-[var(--text-secondary)]">
        {label}
      </label>
      <select
        id={id}
        name={name}
        value={value}
        disabled={disabled}
        aria-invalid={error !== null ? true : undefined}
        aria-describedby={error !== null ? errorId : undefined}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={`h-10 w-full rounded-lg border bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] transition-colors disabled:opacity-50 ${
          error !== null
            ? 'border-[var(--status-rose-border)]'
            : 'border-[var(--border-strong)] hover:border-[var(--text-muted)]'
        }`}
      >
        {allowEmpty ? <option value="">{emptyLabel}</option> : null}
        {onBudget.length > 0 ? (
          <optgroup label="On-Budget (Spendable)">
            {onBudget.map((w) => (
              <option key={w.id} value={w.id}>
                {formatOptionLabel(w)}
              </option>
            ))}
          </optgroup>
        ) : null}
        {liquidSavings.length > 0 ? (
          <optgroup label="Off-Budget · Liquid Savings">
            {liquidSavings.map((w) => (
              <option key={w.id} value={w.id}>
                {formatOptionLabel(w)}
              </option>
            ))}
          </optgroup>
        ) : null}
        {investments.length > 0 ? (
          <optgroup label="Off-Budget · Investments">
            {investments.map((w) => (
              <option key={w.id} value={w.id}>
                {formatOptionLabel(w)}
              </option>
            ))}
          </optgroup>
        ) : null}
        {otherOffBudget.length > 0 ? (
          <optgroup label="Off-Budget">
            {otherOffBudget.map((w) => (
              <option key={w.id} value={w.id}>
                {formatOptionLabel(w)}
              </option>
            ))}
          </optgroup>
        ) : null}
      </select>
      {error !== null ? (
        <p id={errorId} role="alert" className="text-xs text-[var(--status-rose-fg)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

import { usePreferences } from '../preferences/preferences-context';
import { MoneyAmount } from './MoneyAmount';
import { parseAmountInputText } from './amount-utils';

export interface AmountInputProps {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  helperText?: string;
  allowNegative?: boolean;
  allowEmpty?: boolean;
  allowZero?: boolean;
  externalError?: string | null;
  disabled?: boolean;
  showPreview?: boolean;
}

/**
 * Safe decimal + inline calculator expression input (zero `eval`).
 * Displays exact parsed preview through `<MoneyAmount />` to honor Privacy Mask.
 */
export function AmountInput({
  id,
  name,
  label,
  value,
  onChange,
  placeholder = '0 or 100+50…',
  helperText,
  allowNegative = false,
  allowEmpty = false,
  allowZero = true,
  externalError = null,
  disabled = false,
  showPreview = true,
}: AmountInputProps) {
  const { formatOptions } = usePreferences();
  const parsed =
    value.trim().length > 0
      ? parseAmountInputText(value, { allowNegative, allowEmpty, allowZero })
      : { paisa: null, error: null, isExpression: false };

  const displayedError = externalError ?? parsed.error;
  const errorId = `${id}-error`;
  const helpId = `${id}-help`;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-[var(--text-secondary)]">
          {label}
        </label>
        {showPreview && parsed.isExpression && parsed.paisa !== null ? (
          <span className="text-xs text-[var(--text-muted)]" aria-live="polite">
            ={' '}
            <MoneyAmount
              paisa={parsed.paisa}
              className="font-semibold text-[var(--text-primary)]"
            />
          </span>
        ) : null}
      </div>

      <div className="relative flex items-center">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-3 text-sm font-medium text-[var(--text-muted)]"
        >
          {formatOptions.symbol ?? '৳'}
        </span>
        <input
          id={id}
          name={name}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          placeholder={placeholder}
          aria-invalid={displayedError !== null ? true : undefined}
          aria-describedby={
            displayedError !== null ? errorId : helperText !== undefined ? helpId : undefined
          }
          className={`h-10 w-full rounded-lg border bg-[var(--surface-elevated)] pr-3 pl-8 text-sm text-[var(--text-primary)] tabular-nums transition-colors placeholder:text-[var(--text-muted)]/70 disabled:opacity-50 ${
            displayedError !== null
              ? 'border-[var(--status-rose-border)]'
              : 'border-[var(--border-strong)] hover:border-[var(--text-muted)]'
          }`}
        />
      </div>

      {displayedError !== null ? (
        <p id={errorId} role="alert" className="text-xs text-[var(--status-rose-fg)]">
          {displayedError}
        </p>
      ) : helperText !== undefined ? (
        <p id={helpId} className="text-xs text-[var(--text-muted)]">
          {helperText}
        </p>
      ) : null}
    </div>
  );
}

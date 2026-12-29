import type { FormatBdtOptions } from '../../shared/format';
import type { Paisa } from '../../shared/money';
import { usePrivacyMask } from '../privacy/privacy-context';
import { PRIVACY_MASK_TEXT, formatMaskedAmount } from '../privacy/privacy-store';

export interface MoneyAmountProps {
  paisa: Paisa;
  format?: FormatBdtOptions;
  className?: string;
  maskLabel?: string;
  as?: 'span' | 'strong' | 'div';
}

/**
 * Reusable Privacy-Mask-aware monetary display primitive.
 * Every future phase MUST render monetary amounts through this component so
 * masking conceals values without leaking them into DOM text, tooltips, or aria-label.
 */
export function MoneyAmount({
  paisa,
  format,
  className = '',
  maskLabel = 'Amount hidden',
  as = 'span',
}: MoneyAmountProps) {
  const {
    state: { isMasked },
  } = usePrivacyMask();

  const text = formatMaskedAmount(paisa, isMasked, format);
  const combinedClass = `tabular-nums ${className}`.trim();

  if (as === 'strong') {
    return (
      <strong className={combinedClass} aria-label={isMasked ? maskLabel : undefined}>
        {isMasked ? PRIVACY_MASK_TEXT : text}
      </strong>
    );
  }
  if (as === 'div') {
    return (
      <div className={combinedClass} aria-label={isMasked ? maskLabel : undefined}>
        {isMasked ? PRIVACY_MASK_TEXT : text}
      </div>
    );
  }
  return (
    <span className={combinedClass} aria-label={isMasked ? maskLabel : undefined}>
      {isMasked ? PRIVACY_MASK_TEXT : text}
    </span>
  );
}

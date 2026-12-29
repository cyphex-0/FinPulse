import { evaluateExpressionToPaisa } from '../../shared/calculator';
import { tryParseTakaToPaisa, type Paisa } from '../../shared/money';

export interface ParsedAmountInput {
  paisa: Paisa | null;
  error: string | null;
  isExpression: boolean;
}

export function parseAmountInputText(
  raw: string,
  options?: { allowNegative?: boolean; allowEmpty?: boolean; allowZero?: boolean },
): ParsedAmountInput {
  const cleaned = raw.trim().replaceAll(',', '');
  if (cleaned.length === 0) {
    return {
      paisa: null,
      error: options?.allowEmpty === true ? null : 'Enter an amount.',
      isExpression: false,
    };
  }

  const isExpression = /[+\-*/()]/.test(cleaned.replace(/^[+-]/, ''));
  const result = isExpression ? evaluateExpressionToPaisa(cleaned) : tryParseTakaToPaisa(cleaned);

  if (!result.ok) {
    return { paisa: null, error: result.error, isExpression };
  }
  if (options?.allowNegative !== true && result.paisa < 0) {
    return { paisa: null, error: 'Amount cannot be negative.', isExpression };
  }
  if (options?.allowZero === false && result.paisa === 0) {
    return { paisa: null, error: 'Amount must be greater than 0.', isExpression };
  }
  return { paisa: result.paisa, error: null, isExpression };
}

export function formatPaisaForInput(paisa: Paisa | null): string {
  if (paisa === null) {
    return '';
  }
  const neg = paisa < 0;
  const abs = Math.abs(paisa);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  const prefix = neg ? '-' : '';
  return frac === 0
    ? `${prefix}${String(whole)}`
    : `${prefix}${String(whole)}.${String(frac).padStart(2, '0')}`;
}

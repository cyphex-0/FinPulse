import {
  DEFAULT_CURRENCY_SYMBOL,
  DEFAULT_GROUPING_MODE,
  DEFAULT_HIDE_WHOLE_DECIMALS,
} from './constants';
import { assertSafePaisa, type Paisa } from './money';

export type GroupingMode = 'western' | 'lakh_crore';

export interface FormatBdtOptions {
  symbol?: string;
  grouping?: GroupingMode;
  hideWholeDecimals?: boolean;
}

const WESTERN_INT_FORMATTER = new Intl.NumberFormat('en-US', {
  useGrouping: true,
  maximumFractionDigits: 0,
});

const LAKH_CRORE_INT_FORMATTER = new Intl.NumberFormat('en-IN', {
  useGrouping: true,
  maximumFractionDigits: 0,
});

/**
 * Formats signed integer paisa into a BDT display string using manual prefixing.
 *
 * Intentionally avoids `Intl.NumberFormat(..., { currency: 'BDT' })` due to
 * inconsistent outputs across runtimes (empirical caveat §1.4 #5).
 */
export function formatBdt(paisa: Paisa, options?: FormatBdtOptions): string {
  const safePaisa = assertSafePaisa(paisa, 'paisa');
  const symbol = options?.symbol ?? DEFAULT_CURRENCY_SYMBOL;
  const grouping = options?.grouping ?? DEFAULT_GROUPING_MODE;
  const hideWholeDecimals = options?.hideWholeDecimals ?? DEFAULT_HIDE_WHOLE_DECIMALS;

  const isNegative = safePaisa < 0;
  const absBig = isNegative ? -BigInt(safePaisa) : BigInt(safePaisa);
  const wholeTaka = Number(absBig / 100n);
  const fractionPaisa = Number(absBig % 100n);

  const formatter = grouping === 'lakh_crore' ? LAKH_CRORE_INT_FORMATTER : WESTERN_INT_FORMATTER;
  const wholeFormatted = formatter.format(wholeTaka);
  const showDecimals = !(hideWholeDecimals && fractionPaisa === 0);
  const decimalSuffix = showDecimals ? `.${String(fractionPaisa).padStart(2, '0')}` : '';

  return `${isNegative ? '-' : ''}${symbol}${wholeFormatted}${decimalSuffix}`;
}

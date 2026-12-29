import { describe, expect, it } from 'vitest';
import { formatBdt } from '../../src/shared/format.ts';

describe('formatBdt (manual-prefix, never Intl currency: BDT)', () => {
  it('formats Western grouping by default and hides .00 on whole Taka', () => {
    expect(formatBdt(12500000)).toBe('৳125,000');
    expect(formatBdt(12345678900)).toBe('৳123,456,789');
    expect(formatBdt(0)).toBe('৳0');
    expect(formatBdt(-0)).toBe('৳0');
    expect(formatBdt(5000)).toBe('৳50');
  });

  it('formats Lakh/Crore grouping when grouping is lakh_crore', () => {
    expect(formatBdt(12500000, { grouping: 'lakh_crore' })).toBe('৳1,25,000');
    expect(formatBdt(12345678900, { grouping: 'lakh_crore' })).toBe('৳12,34,56,789');
    expect(formatBdt(100000000, { grouping: 'lakh_crore' })).toBe('৳10,00,000');
    expect(formatBdt(99900, { grouping: 'lakh_crore' })).toBe('৳999');
  });

  it('always displays two decimal places for non-zero paisa and respects hideWholeDecimals', () => {
    expect(formatBdt(12500050)).toBe('৳125,000.50');
    expect(formatBdt(12500005)).toBe('৳125,000.05');
    expect(formatBdt(50)).toBe('৳0.50');
    expect(formatBdt(5)).toBe('৳0.05');
    expect(formatBdt(12500000, { hideWholeDecimals: false })).toBe('৳125,000.00');
    expect(formatBdt(0, { hideWholeDecimals: false })).toBe('৳0.00');
    expect(formatBdt(12500000, { grouping: 'lakh_crore', hideWholeDecimals: false })).toBe(
      '৳1,25,000.00',
    );
  });

  it('places minus sign strictly before the currency symbol', () => {
    expect(formatBdt(-123400)).toBe('-৳1,234');
    expect(formatBdt(-123450)).toBe('-৳1,234.50');
    expect(formatBdt(-123405, { grouping: 'lakh_crore' })).toBe('-৳1,234.05');
    expect(formatBdt(-12500000, { grouping: 'lakh_crore' })).toBe('-৳1,25,000');
    expect(formatBdt(-50)).toBe('-৳0.50');
    expect(formatBdt(-123400, { hideWholeDecimals: false })).toBe('-৳1,234.00');
  });

  it('supports a custom currency symbol and rejects unsafe inputs', () => {
    expect(formatBdt(50000, { symbol: 'Tk ' })).toBe('Tk 500');
    expect(formatBdt(-50000, { symbol: 'Tk ' })).toBe('-Tk 500');
    expect(formatBdt(12500000)).not.toContain('BDT');
    expect(() => formatBdt(12.5)).toThrow();
    expect(() => formatBdt(Number.NaN)).toThrow();
    expect(() => formatBdt(Number.POSITIVE_INFINITY)).toThrow();
  });

  it('formats MAX_SAFE_INTEGER and MIN_SAFE_INTEGER paisa accurately', () => {
    expect(formatBdt(Number.MAX_SAFE_INTEGER)).toBe('৳90,071,992,547,409.91');
    expect(formatBdt(Number.MIN_SAFE_INTEGER)).toBe('-৳90,071,992,547,409.91');
  });
});

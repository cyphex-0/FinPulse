import { describe, expect, it } from 'vitest';
import {
  absPaisa,
  addPaisa,
  assertSafePaisa,
  dividePaisaHalfUp,
  isSafePaisa,
  parseTakaToPaisa,
  percentOfPaisa,
  subPaisa,
  sumPaisa,
  tryParseTakaToPaisa,
} from '../../src/shared/money.ts';

describe('money helpers (exact signed integer paisa)', () => {
  it('accepts safe integers and normalizes -0 to 0', () => {
    expect(assertSafePaisa(0)).toBe(0);
    expect(Object.is(assertSafePaisa(-0), 0)).toBe(true);
    expect(assertSafePaisa(12550)).toBe(12550);
    expect(assertSafePaisa(-9900)).toBe(-9900);
    expect(assertSafePaisa(Number.MAX_SAFE_INTEGER)).toBe(9007199254740991);
    expect(assertSafePaisa(Number.MIN_SAFE_INTEGER)).toBe(-9007199254740991);
    expect(isSafePaisa(500)).toBe(true);
    expect(isSafePaisa(12.5)).toBe(false);
    expect(isSafePaisa(Number.NaN)).toBe(false);
    expect(isSafePaisa(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isSafePaisa('500')).toBe(false);
  });

  it('rejects NaN, Infinity, floats, and unsafe integers', () => {
    expect(() => assertSafePaisa(Number.NaN)).toThrow();
    expect(() => assertSafePaisa(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => assertSafePaisa(Number.NEGATIVE_INFINITY)).toThrow();
    expect(() => assertSafePaisa(0.1)).toThrow();
    expect(() => assertSafePaisa(100.01)).toThrow();
    expect(() => assertSafePaisa(Number.MAX_SAFE_INTEGER + 1)).toThrow();
    expect(() => assertSafePaisa(Number.MIN_SAFE_INTEGER - 1)).toThrow();
  });

  it('parses decimal and integer Taka inputs with exact half-up rounding', () => {
    expect(parseTakaToPaisa('0')).toBe(0);
    expect(parseTakaToPaisa('-0.00')).toBe(0);
    expect(Object.is(parseTakaToPaisa('-0.00'), 0)).toBe(true);
    expect(parseTakaToPaisa('125')).toBe(12500);
    expect(parseTakaToPaisa('125.5')).toBe(12550);
    expect(parseTakaToPaisa('125.05')).toBe(12505);
    expect(parseTakaToPaisa('.5')).toBe(50);
    expect(parseTakaToPaisa('12.')).toBe(1200);
    expect(parseTakaToPaisa('1,25,000.75')).toBe(12500075);
    expect(parseTakaToPaisa('1,250.50')).toBe(125050);
    expect(parseTakaToPaisa('+42.10')).toBe(4210);
    expect(parseTakaToPaisa('-1234.50')).toBe(-123450);
    // Exact half-up (symmetric half away from zero) — IEEE-754 float trap: 1.005 * 100 === 100.49999999999999
    expect(parseTakaToPaisa('1.005')).toBe(101);
    expect(parseTakaToPaisa('1.0049')).toBe(100);
    expect(parseTakaToPaisa('-10.005')).toBe(-1001);
    expect(parseTakaToPaisa('-10.004')).toBe(-1000);
    expect(parseTakaToPaisa(1.005)).toBe(101);
    expect(parseTakaToPaisa(125.5)).toBe(12550);
    expect(parseTakaToPaisa(-50)).toBe(-5000);
  });

  it('rejects invalid or overflowing Taka inputs', () => {
    expect(() => parseTakaToPaisa('')).toThrow();
    expect(() => parseTakaToPaisa('   ')).toThrow();
    expect(() => parseTakaToPaisa('abc')).toThrow();
    expect(() => parseTakaToPaisa('12.3.4')).toThrow();
    expect(() => parseTakaToPaisa('1e5')).toThrow();
    expect(() => parseTakaToPaisa('.')).toThrow();
    expect(() => parseTakaToPaisa(Number.NaN)).toThrow();
    expect(() => parseTakaToPaisa(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => parseTakaToPaisa('90071992547410.00')).toThrow();

    const failed = tryParseTakaToPaisa('invalid');
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.error.length).toBeGreaterThan(0);
    }
    expect(tryParseTakaToPaisa('50.25')).toEqual({ ok: true, paisa: 5025 });
  });

  it('performs exact add, subtract, sum, and abs with overflow and float guards', () => {
    expect(addPaisa(10, 20)).toBe(30);
    expect(subPaisa(5000, 1250)).toBe(3750);
    expect(subPaisa(100, 250)).toBe(-150);
    expect(sumPaisa([])).toBe(0);
    expect(sumPaisa([2000, 3500, 1500])).toBe(7000);
    expect(sumPaisa([100, -100])).toBe(0);
    expect(absPaisa(-4500)).toBe(4500);
    expect(absPaisa(4500)).toBe(4500);

    expect(() => addPaisa(Number.MAX_SAFE_INTEGER, 1)).toThrow();
    expect(() => subPaisa(Number.MIN_SAFE_INTEGER, 1)).toThrow();
    expect(() => addPaisa(10.5, 1)).toThrow();
    expect(() => subPaisa(10, 1.5)).toThrow();
    expect(() => sumPaisa([Number.MAX_SAFE_INTEGER, 2, -2])).toThrow();
    expect(() => absPaisa(Number.NaN)).toThrow();
  });

  it('divides paisa with deterministic half-up rounding and rejects zero/invalid divisors', () => {
    expect(dividePaisaHalfUp(100, 2)).toBe(50);
    expect(dividePaisaHalfUp(100, 3)).toBe(33);
    expect(dividePaisaHalfUp(200, 3)).toBe(67);
    expect(dividePaisaHalfUp(5, 2)).toBe(3);
    expect(dividePaisaHalfUp(-5, 2)).toBe(-3);
    expect(dividePaisaHalfUp(5, -2)).toBe(-3);
    expect(dividePaisaHalfUp(-5, -2)).toBe(3);
    expect(dividePaisaHalfUp(1000, 2.5)).toBe(400);
    expect(dividePaisaHalfUp(0, 7)).toBe(0);
    expect(Object.is(dividePaisaHalfUp(0, -7), 0)).toBe(true);

    expect(() => dividePaisaHalfUp(100, 0)).toThrow();
    expect(() => dividePaisaHalfUp(100, -0)).toThrow();
    expect(() => dividePaisaHalfUp(100, Number.NaN)).toThrow();
    expect(() => dividePaisaHalfUp(100, Number.POSITIVE_INFINITY)).toThrow();
    expect(() => dividePaisaHalfUp(10.5, 2)).toThrow();
  });

  it('computes exact percentage of paisa without float drift', () => {
    expect(percentOfPaisa(10000, 80)).toBe(8000);
    expect(percentOfPaisa(1005, 10)).toBe(101);
    expect(percentOfPaisa(-1005, 10)).toBe(-101);
    expect(percentOfPaisa(10000, 12.5)).toBe(1250);
    expect(percentOfPaisa(10000, 0)).toBe(0);
    expect(percentOfPaisa(2900, 10)).toBe(290); // 29 * 0.1 float trap check

    expect(() => percentOfPaisa(Number.MAX_SAFE_INTEGER, 200)).toThrow();
    expect(() => percentOfPaisa(100, Number.NaN)).toThrow();
    expect(() => percentOfPaisa(100.5, 10)).toThrow();
  });
});

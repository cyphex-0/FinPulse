import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateExpressionToPaisa } from '../../src/shared/calculator.ts';

describe('evaluateExpressionToPaisa (safe zero-eval recursive-descent parser)', () => {
  it('evaluates PRD example and basic addition/subtraction to exact paisa', () => {
    expect(evaluateExpressionToPaisa('20+35+15')).toEqual({ ok: true, paisa: 7000 });
    expect(evaluateExpressionToPaisa(' 100 - 25.50 + 0.50 ')).toEqual({ ok: true, paisa: 7500 });
    expect(evaluateExpressionToPaisa('.5 + .25')).toEqual({ ok: true, paisa: 75 });
    expect(evaluateExpressionToPaisa('12. + 3')).toEqual({ ok: true, paisa: 1500 });
    expect(evaluateExpressionToPaisa('0')).toEqual({ ok: true, paisa: 0 });
  });

  it('respects operator precedence, parentheses, and unary +/-', () => {
    expect(evaluateExpressionToPaisa('2+3*4')).toEqual({ ok: true, paisa: 1400 });
    expect(evaluateExpressionToPaisa('(2+3)*4')).toEqual({ ok: true, paisa: 2000 });
    expect(evaluateExpressionToPaisa('((10 + 5) * 2 - 6) / 4')).toEqual({ ok: true, paisa: 600 });
    expect(evaluateExpressionToPaisa('-10 + 25')).toEqual({ ok: true, paisa: 1500 });
    expect(evaluateExpressionToPaisa('10 + -5')).toEqual({ ok: true, paisa: 500 });
    expect(evaluateExpressionToPaisa('-(2 + 3) * 4')).toEqual({ ok: true, paisa: -2000 });
    expect(evaluateExpressionToPaisa('+7.5')).toEqual({ ok: true, paisa: 750 });
    expect(evaluateExpressionToPaisa('--5')).toEqual({ ok: true, paisa: 500 });
    expect(Object.is(evaluateExpressionToPaisa('-0'), undefined)).toBe(false);
    const negZero = evaluateExpressionToPaisa('-0');
    expect(negZero.ok).toBe(true);
    if (negZero.ok) {
      expect(Object.is(negZero.paisa, 0)).toBe(true);
    }
  });

  it('uses exact rational math and deterministic half-up rounding to integer paisa', () => {
    expect(evaluateExpressionToPaisa('0.1 + 0.2')).toEqual({ ok: true, paisa: 30 });
    expect(evaluateExpressionToPaisa('(1 / 3) * 3')).toEqual({ ok: true, paisa: 100 });
    expect(evaluateExpressionToPaisa('100 / 3')).toEqual({ ok: true, paisa: 3333 });
    expect(evaluateExpressionToPaisa('200 / 3')).toEqual({ ok: true, paisa: 6667 });
    expect(evaluateExpressionToPaisa('1.005')).toEqual({ ok: true, paisa: 101 });
    expect(evaluateExpressionToPaisa('-1.005')).toEqual({ ok: true, paisa: -101 });
  });

  it('returns structured errors on division by zero, invalid syntax, empty input, and overflow', () => {
    expect(evaluateExpressionToPaisa('')).toMatchObject({ ok: false, code: 'EMPTY' });
    expect(evaluateExpressionToPaisa('   ')).toMatchObject({ ok: false, code: 'EMPTY' });
    expect(evaluateExpressionToPaisa('10 / 0')).toMatchObject({
      ok: false,
      code: 'DIVISION_BY_ZERO',
    });
    expect(evaluateExpressionToPaisa('10 / (5 - 5)')).toMatchObject({
      ok: false,
      code: 'DIVISION_BY_ZERO',
    });
    expect(evaluateExpressionToPaisa('(2 + 3')).toMatchObject({
      ok: false,
      code: 'UNBALANCED_PARENS',
    });
    expect(evaluateExpressionToPaisa('2 + 3)')).toMatchObject({
      ok: false,
      code: 'UNBALANCED_PARENS',
    });
    expect(evaluateExpressionToPaisa('2 + * 3')).toMatchObject({
      ok: false,
      code: 'INVALID_SYNTAX',
    });
    expect(evaluateExpressionToPaisa('2 +')).toMatchObject({
      ok: false,
      code: 'INVALID_SYNTAX',
    });
    expect(evaluateExpressionToPaisa('()')).toMatchObject({
      ok: false,
      code: 'INVALID_SYNTAX',
    });
    expect(evaluateExpressionToPaisa('1.2.3')).toMatchObject({
      ok: false,
      code: 'INVALID_SYNTAX',
    });
    expect(evaluateExpressionToPaisa('2 3')).toMatchObject({
      ok: false,
      code: 'INVALID_SYNTAX',
    });
    expect(evaluateExpressionToPaisa('99999999999999999')).toMatchObject({
      ok: false,
      code: 'OVERFLOW',
    });
  });

  it('rejects injection attempts, oversized expressions, and excessive nesting', () => {
    const malicious = [
      'alert(1)',
      'process.exit(1)',
      'globalThis.constructor',
      'eval("1+1")',
      'new Function("return 1")()',
      '1+1; drop table transactions',
      '1+`2`',
      '2**3',
      '__proto__',
    ];
    for (const input of malicious) {
      const result = evaluateExpressionToPaisa(input);
      expect(result.ok).toBe(false);
    }

    expect(evaluateExpressionToPaisa('1+'.repeat(120) + '1')).toMatchObject({
      ok: false,
      code: 'TOO_LONG',
    });
    expect(evaluateExpressionToPaisa('('.repeat(33) + '1' + ')'.repeat(33))).toMatchObject({
      ok: false,
      code: 'TOO_DEEP',
    });
  });

  it('contains zero eval or Function constructor calls in source', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/shared/calculator.ts'), 'utf8');
    expect(source).not.toMatch(/\beval\s*\(/);
    expect(source).not.toMatch(/\bnew\s+Function\b/);
    expect(source).not.toMatch(/\bFunction\s*\(/);
  });
});

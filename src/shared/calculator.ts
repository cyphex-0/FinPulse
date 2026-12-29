import { divBigIntHalfUp, type Paisa } from './money';

export type CalcErrorCode =
  | 'EMPTY'
  | 'TOO_LONG'
  | 'TOO_DEEP'
  | 'INVALID_CHARACTER'
  | 'INVALID_SYNTAX'
  | 'UNBALANCED_PARENS'
  | 'DIVISION_BY_ZERO'
  | 'OVERFLOW';

export type CalcResult =
  { ok: true; paisa: Paisa } | { ok: false; code: CalcErrorCode; error: string };

const MAX_EXPRESSION_LENGTH = 200;
const MAX_PAREN_DEPTH = 32;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);

interface Rational {
  num: bigint;
  den: bigint;
}

type Token =
  | { type: 'number'; value: Rational }
  | { type: 'op'; value: '+' | '-' | '*' | '/' }
  | { type: 'lparen' }
  | { type: 'rparen' };

class CalcError extends Error {
  readonly code: CalcErrorCode;

  constructor(code: CalcErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

function reduceRational(num: bigint, den: bigint): Rational {
  if (den === 0n) {
    throw new CalcError('DIVISION_BY_ZERO', 'Division by zero.');
  }
  if (num === 0n) {
    return { num: 0n, den: 1n };
  }
  const sign = den < 0n ? -1n : 1n;
  const sNum = num * sign;
  const sDen = den * sign;
  const g = gcdBigInt(sNum, sDen);
  return { num: sNum / g, den: sDen / g };
}

function parseNumberLiteral(text: string): Rational {
  const dotIndex = text.indexOf('.');
  if (dotIndex === -1) {
    return { num: BigInt(text), den: 1n };
  }
  const intPart = text.slice(0, dotIndex) || '0';
  const fracPart = text.slice(dotIndex + 1);
  return reduceRational(BigInt(`${intPart}${fracPart}`), 10n ** BigInt(fracPart.length));
}

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (ch === undefined) {
      break;
    }
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      const start = i;
      let dotCount = 0;
      while (i < expr.length) {
        const cur = expr[i];
        if (cur === undefined) {
          break;
        }
        if (cur >= '0' && cur <= '9') {
          i += 1;
        } else if (cur === '.') {
          dotCount += 1;
          if (dotCount > 1) {
            throw new CalcError('INVALID_SYNTAX', 'Invalid decimal number format.');
          }
          i += 1;
        } else {
          break;
        }
      }
      const literal = expr.slice(start, i);
      if (literal === '.') {
        throw new CalcError('INVALID_SYNTAX', 'Lone decimal point is not a valid number.');
      }
      tokens.push({ type: 'number', value: parseNumberLiteral(literal) });
      continue;
    }
    throw new CalcError('INVALID_CHARACTER', `Unsupported character "${ch}".`);
  }

  return tokens;
}

class ExpressionParser {
  private readonly tokens: readonly Token[];
  private pos = 0;
  private depth = 0;

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  parse(): Rational {
    const value = this.parseExpression();
    if (this.pos < this.tokens.length) {
      const remaining = this.tokens[this.pos];
      if (remaining?.type === 'rparen') {
        throw new CalcError('UNBALANCED_PARENS', 'Unmatched closing parenthesis.');
      }
      throw new CalcError('INVALID_SYNTAX', 'Unexpected trailing token.');
    }
    return value;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private consume(): Token | undefined {
    const tok = this.tokens[this.pos];
    this.pos += 1;
    return tok;
  }

  private parseExpression(): Rational {
    let left = this.parseTerm();
    for (;;) {
      const tok = this.peek();
      if (tok?.type !== 'op' || (tok.value !== '+' && tok.value !== '-')) {
        break;
      }
      this.consume();
      const right = this.parseTerm();
      left =
        tok.value === '+'
          ? reduceRational(left.num * right.den + right.num * left.den, left.den * right.den)
          : reduceRational(left.num * right.den - right.num * left.den, left.den * right.den);
    }
    return left;
  }

  private parseTerm(): Rational {
    let left = this.parseUnary();
    for (;;) {
      const tok = this.peek();
      if (tok?.type !== 'op' || (tok.value !== '*' && tok.value !== '/')) {
        break;
      }
      this.consume();
      const right = this.parseUnary();
      if (tok.value === '*') {
        left = reduceRational(left.num * right.num, left.den * right.den);
      } else {
        if (right.num === 0n) {
          throw new CalcError('DIVISION_BY_ZERO', 'Division by zero.');
        }
        left = reduceRational(left.num * right.den, left.den * right.num);
      }
    }
    return left;
  }

  private parseUnary(): Rational {
    const tok = this.peek();
    if (tok?.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      this.consume();
      const operand = this.parseUnary();
      return tok.value === '-' ? { num: -operand.num, den: operand.den } : operand;
    }
    return this.parsePrimary();
  }

  private parsePrimary(): Rational {
    const tok = this.consume();
    if (tok === undefined) {
      throw new CalcError('INVALID_SYNTAX', 'Unexpected end of expression.');
    }
    if (tok.type === 'number') {
      return tok.value;
    }
    if (tok.type === 'lparen') {
      this.depth += 1;
      if (this.depth > MAX_PAREN_DEPTH) {
        throw new CalcError('TOO_DEEP', 'Parentheses nesting is too deep.');
      }
      const inner = this.parseExpression();
      const close = this.consume();
      if (close?.type !== 'rparen') {
        throw new CalcError('UNBALANCED_PARENS', 'Missing closing parenthesis.');
      }
      this.depth -= 1;
      return inner;
    }
    if (tok.type === 'rparen') {
      throw new CalcError('INVALID_SYNTAX', 'Unexpected closing parenthesis.');
    }
    throw new CalcError('INVALID_SYNTAX', `Unexpected operator "${tok.value}".`);
  }
}

/**
 * Safely evaluates an arithmetic Taka expression (e.g. `"20+35+15"`) into signed
 * safe integer paisa rounded half-up, using exact BigInt rational arithmetic and
 * recursive-descent parsing with zero dynamic code execution.
 */
export function evaluateExpressionToPaisa(expression: string): CalcResult {
  const trimmed = expression.trim();
  if (trimmed.length === 0) {
    return { ok: false, code: 'EMPTY', error: 'Expression is empty.' };
  }
  if (trimmed.length > MAX_EXPRESSION_LENGTH) {
    return {
      ok: false,
      code: 'TOO_LONG',
      error: `Expression exceeds ${String(MAX_EXPRESSION_LENGTH)} characters.`,
    };
  }

  try {
    const tokens = tokenize(trimmed);
    const parser = new ExpressionParser(tokens);
    const rational = parser.parse();
    const paisaBigInt = divBigIntHalfUp(rational.num * 100n, rational.den);
    if (paisaBigInt > MAX_SAFE_BIGINT || paisaBigInt < MIN_SAFE_BIGINT) {
      return {
        ok: false,
        code: 'OVERFLOW',
        error: 'Result exceeds safe monetary range.',
      };
    }
    const paisa = Number(paisaBigInt);
    return { ok: true, paisa: Object.is(paisa, -0) ? 0 : paisa };
  } catch (err) {
    if (err instanceof CalcError) {
      return { ok: false, code: err.code, error: err.message };
    }
    return { ok: false, code: 'INVALID_SYNTAX', error: 'Invalid expression.' };
  }
}

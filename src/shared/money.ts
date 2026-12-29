const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const DECIMAL_INPUT_RE = /^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))$/;

export type Paisa = number;

export type ParsePaisaResult = { ok: true; paisa: Paisa } | { ok: false; error: string };

/**
 * Verifies a value is a safe integer representing exact signed minor units (paisa).
 * Normalizes `-0` to `0`.
 */
export function assertSafePaisa(value: number, label = 'amount'): Paisa {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite safe integer in paisa.`);
  }
  if (!Number.isInteger(value)) {
    throw new RangeError(
      `${label} must be an integer number of paisa (got float ${String(value)}).`,
    );
  }
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} exceeds safe integer paisa bounds.`);
  }
  return Object.is(value, -0) ? 0 : value;
}

export function isSafePaisa(value: unknown): value is Paisa {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

function bigIntToSafePaisa(value: bigint, label = 'result'): Paisa {
  if (value > MAX_SAFE_BIGINT || value < MIN_SAFE_BIGINT) {
    throw new RangeError(`${label} exceeds safe integer paisa bounds.`);
  }
  const num = Number(value);
  return Object.is(num, -0) ? 0 : num;
}

/**
 * Exact integer division rounded half-up (symmetric half away from zero).
 */
export function divBigIntHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new RangeError('Division by zero.');
  }
  const isNegative = numerator < 0n !== denominator < 0n;
  const absNum = numerator < 0n ? -numerator : numerator;
  const absDen = denominator < 0n ? -denominator : denominator;
  const quotient = absNum / absDen;
  const remainder = absNum % absDen;
  const rounded = remainder * 2n >= absDen ? quotient + 1n : quotient;
  if (rounded === 0n) {
    return 0n;
  }
  return isNegative ? -rounded : rounded;
}

interface DecimalRational {
  num: bigint;
  den: bigint;
}

function parseFiniteDecimalStringToRational(raw: string, label: string): DecimalRational {
  const normalized = raw.trim().replaceAll(',', '');
  if (normalized.length === 0) {
    throw new RangeError(`${label} must not be empty.`);
  }
  const match = DECIMAL_INPUT_RE.exec(normalized);
  if (!match) {
    throw new RangeError(`${label} is not a valid decimal number: "${raw}".`);
  }
  const sign = match[1] === '-' ? -1n : 1n;
  const intPart = match[2] ?? '0';
  const fracPart = match[3] ?? match[4] ?? '';
  const digits = `${intPart}${fracPart}`;
  const scale = 10n ** BigInt(fracPart.length);
  return {
    num: sign * BigInt(digits),
    den: scale,
  };
}

function numberToDecimalString(value: number, label: string): string {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} must be finite.`);
  }
  const str = String(value);
  // Expand JS scientific notation (e.g., 1e-7) cleanly without losing digits.
  if (!/[eE]/.test(str)) {
    return str;
  }
  const [mantissa = '0', expStr = '0'] = str.split(/[eE]/);
  const exp = Number.parseInt(expStr, 10);
  const negative = mantissa.startsWith('-');
  const unsigned = negative ? mantissa.slice(1) : mantissa;
  const [intPart = '0', fracPart = ''] = unsigned.split('.');
  const digits = `${intPart}${fracPart}`;
  const decimalPos = intPart.length + exp;
  let expanded: string;
  if (decimalPos <= 0) {
    expanded = `0.${'0'.repeat(-decimalPos)}${digits}`;
  } else if (decimalPos >= digits.length) {
    expanded = `${digits}${'0'.repeat(decimalPos - digits.length)}`;
  } else {
    expanded = `${digits.slice(0, decimalPos)}.${digits.slice(decimalPos)}`;
  }
  return negative ? `-${expanded}` : expanded;
}

/**
 * Parses a decimal or integer Taka input (e.g. `"1,250.50"`, `"1.005"`, `-50`)
 * into signed safe integer paisa with deterministic half-up rounding
 * (symmetric half away from zero).
 */
export function parseTakaToPaisa(input: string | number): Paisa {
  let rational: DecimalRational;
  if (typeof input === 'number') {
    rational = parseFiniteDecimalStringToRational(numberToDecimalString(input, 'amount'), 'amount');
  } else if (typeof input === 'string') {
    rational = parseFiniteDecimalStringToRational(input, 'amount');
  } else {
    throw new RangeError('amount must be a decimal string or finite number.');
  }

  const paisaBigInt = divBigIntHalfUp(rational.num * 100n, rational.den);
  return bigIntToSafePaisa(paisaBigInt, 'amount');
}

export function tryParseTakaToPaisa(input: string | number): ParsePaisaResult {
  try {
    return { ok: true, paisa: parseTakaToPaisa(input) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid monetary amount.',
    };
  }
}

export function addPaisa(a: Paisa, b: Paisa): Paisa {
  const safeA = assertSafePaisa(a, 'left operand');
  const safeB = assertSafePaisa(b, 'right operand');
  return bigIntToSafePaisa(BigInt(safeA) + BigInt(safeB), 'sum');
}

export function subPaisa(a: Paisa, b: Paisa): Paisa {
  const safeA = assertSafePaisa(a, 'left operand');
  const safeB = assertSafePaisa(b, 'right operand');
  return bigIntToSafePaisa(BigInt(safeA) - BigInt(safeB), 'difference');
}

export function sumPaisa(values: readonly Paisa[]): Paisa {
  let total = 0n;
  for (let i = 0; i < values.length; i += 1) {
    const item = values[i];
    if (item === undefined) {
      continue;
    }
    const safe = assertSafePaisa(item, `item[${String(i)}]`);
    total += BigInt(safe);
    if (total > MAX_SAFE_BIGINT || total < MIN_SAFE_BIGINT) {
      throw new RangeError('sum exceeds safe integer paisa bounds.');
    }
  }
  return bigIntToSafePaisa(total, 'sum');
}

export function absPaisa(paisa: Paisa): Paisa {
  const safe = assertSafePaisa(paisa, 'amount');
  return safe < 0 ? -safe : safe;
}

export function dividePaisaHalfUp(paisa: Paisa, divisor: number): Paisa {
  const safePaisa = assertSafePaisa(paisa, 'dividend');
  if (typeof divisor !== 'number' || !Number.isFinite(divisor) || divisor === 0) {
    throw new RangeError('divisor must be a non-zero finite number.');
  }
  if (Number.isSafeInteger(divisor)) {
    return bigIntToSafePaisa(divBigIntHalfUp(BigInt(safePaisa), BigInt(divisor)), 'quotient');
  }
  const rational = parseFiniteDecimalStringToRational(
    numberToDecimalString(divisor, 'divisor'),
    'divisor',
  );
  if (rational.num === 0n) {
    throw new RangeError('divisor must be non-zero.');
  }
  return bigIntToSafePaisa(
    divBigIntHalfUp(BigInt(safePaisa) * rational.den, rational.num),
    'quotient',
  );
}

/**
 * Computes exact `amountPaisa * (percent / 100)` rounded half-up to safe integer paisa.
 */
export function percentOfPaisa(amountPaisa: Paisa, percent: number): Paisa {
  const safeAmount = assertSafePaisa(amountPaisa, 'amount');
  if (typeof percent !== 'number' || !Number.isFinite(percent)) {
    throw new RangeError('percent must be a finite number.');
  }
  const rational = parseFiniteDecimalStringToRational(
    numberToDecimalString(percent, 'percent'),
    'percent',
  );
  return bigIntToSafePaisa(
    divBigIntHalfUp(BigInt(safeAmount) * rational.num, rational.den * 100n),
    'percentage',
  );
}

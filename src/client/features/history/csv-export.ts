import { utcToLocalTimeHHMM } from '../../../shared/calendar';
import { DEFAULT_TIMEZONE } from '../../../shared/constants';
import { assertSafePaisa, type Paisa } from '../../../shared/money';
import type { TransactionKind } from '../../../shared/schema';
import type { HistoryDateGroup, HistorySearchIndex } from './history-filter';

const UTF8_BOM = '\uFEFF';
const FORMULA_TRIGGER_RE = /^(?:[=+\-@\t\r]|[\t\r ]+[=+\-@])/;
const CSV_NEEDS_QUOTING_RE = /[",\r\n\t]/;

function quoteRfc4180(value: string): string {
  if (CSV_NEEDS_QUOTING_RE.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

/**
 * Neutralizes CSV/Excel formula injection on TEXT columns strictly:
 * prepends a single quote `'` when the cell starts with `=`, `+`, `-`, `@`, `\t`, `\r`
 * (including leading-whitespace bypasses like `"  =SUM(1)"`), while keeping UTF-8
 * Bengali text and normal mid-string hyphens completely intact.
 */
export function neutralizeCsvTextCell(raw: string): string {
  const safe = FORMULA_TRIGGER_RE.test(raw) ? `'${raw}` : raw;
  return quoteRfc4180(safe);
}

/**
 * Formats signed integer paisa as an exact plain numeric CSV cell (no symbol,
 * no grouping commas, NEVER formula-neutralized so negative numbers remain numeric).
 */
export function formatCsvNumericAmount(paisa: Paisa): string {
  const safe = assertSafePaisa(paisa, 'CSV amount');
  if (safe === 0) {
    return '0';
  }
  const isNeg = safe < 0;
  const absBig = isNeg ? -BigInt(safe) : BigInt(safe);
  const whole = absBig / 100n;
  const frac = absBig % 100n;
  const prefix = isNeg ? '-' : '';
  return frac === 0n
    ? `${prefix}${whole.toString()}`
    : `${prefix}${whole.toString()}.${frac.toString().padStart(2, '0')}`;
}

function formatKindLabel(kind: TransactionKind): string {
  switch (kind) {
    case 'expense':
      return 'Expense';
    case 'income':
      return 'Income';
    case 'transfer':
      return 'Transfer';
    case 'balance_adjustment':
      return 'Balance Adjustment';
    case 'debt_movement':
      return 'Debt Movement';
  }
}

export interface BuildCsvOptions {
  timeZone?: string;
}

const CSV_HEADERS = [
  'Date',
  'Time',
  'Kind',
  'Wallet',
  'Target Wallet',
  'Parent Category',
  'Sub-Category',
  'Necessity',
  'Tags',
  'Note',
  'Contact / Student',
  'Split Details',
  'Signed Amount',
  'Outflow',
  'Inflow',
] as const;

/**
 * Builds an unmasked, UTF-8 BOM-prefixed, Windows Excel-compatible CSV strictly from
 * the currently filtered History groups (ignores Privacy Mask intentionally).
 */
export function buildTransactionsCsv(
  groups: readonly HistoryDateGroup[],
  index: HistorySearchIndex,
  options?: BuildCsvOptions,
): string {
  const timeZone = options?.timeZone ?? DEFAULT_TIMEZONE;
  const lines: string[] = [CSV_HEADERS.map((h) => neutralizeCsvTextCell(h)).join(',')];

  for (const group of groups) {
    for (const item of group.items) {
      const tx = item.transaction;
      const time = utcToLocalTimeHHMM(tx.occurredAt, timeZone);

      let signedPaisa: Paisa;
      let outflowCell = '';
      let inflowCell = '';

      if (tx.kind === 'expense') {
        signedPaisa = -tx.totalAmountPaisa;
        outflowCell = formatCsvNumericAmount(tx.totalAmountPaisa);
      } else if (tx.kind === 'income') {
        signedPaisa = tx.totalAmountPaisa;
        inflowCell = formatCsvNumericAmount(tx.totalAmountPaisa);
      } else {
        // transfer uses positive magnitude; balance_adjustment / debt_movement keep signed delta
        signedPaisa = tx.totalAmountPaisa;
      }

      const splitDetails =
        tx.isSplit && item.splits.length > 0
          ? item.splits
              .map((sp) => {
                const subName = index.categoryById.get(sp.subCategoryId)?.name ?? 'Uncategorized';
                const nec = sp.necessity === 'want' ? 'Want' : 'Essential';
                return `${subName}: ${formatCsvNumericAmount(sp.amountPaisa)} (${nec})`;
              })
              .join('; ')
          : '';

      const tagsList = [...item.tagSet].map((t) => `#${t}`).join(' ');
      const necessityLabel =
        tx.kind === 'expense' || tx.kind === 'income'
          ? tx.isSplit
            ? 'Mixed'
            : tx.necessity === 'want'
              ? 'Want'
              : 'Essential'
          : '';
      const contactOrStudent = item.student?.name ?? item.contact?.name ?? '';

      const row = [
        neutralizeCsvTextCell(tx.date),
        neutralizeCsvTextCell(time),
        neutralizeCsvTextCell(formatKindLabel(tx.kind)),
        neutralizeCsvTextCell(item.wallet?.name ?? ''),
        neutralizeCsvTextCell(item.targetWallet?.name ?? ''),
        neutralizeCsvTextCell(tx.isSplit ? 'Split' : (item.parentCategory?.name ?? '')),
        neutralizeCsvTextCell(tx.isSplit ? 'Split' : (item.subCategory?.name ?? '')),
        neutralizeCsvTextCell(necessityLabel),
        neutralizeCsvTextCell(tagsList),
        neutralizeCsvTextCell(tx.note ?? ''),
        neutralizeCsvTextCell(contactOrStudent),
        neutralizeCsvTextCell(splitDetails),
        // Numeric columns strictly NEVER pass through neutralizeCsvTextCell
        formatCsvNumericAmount(signedPaisa),
        outflowCell,
        inflowCell,
      ];
      lines.push(row.join(','));
    }
  }

  return `${UTF8_BOM}${lines.join('\r\n')}\r\n`;
}

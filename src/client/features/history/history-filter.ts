import type { AccountingSnapshot } from '../../../shared/accounting/types';
import {
  addDaysToLocalDate,
  daysInMonth,
  isValidLocalDate,
  prevMonth,
  type LocalDate,
  type MonthKey,
} from '../../../shared/calendar';
import { dividePaisaHalfUp, type Paisa } from '../../../shared/money';
import {
  TRANSACTION_KINDS,
  normalizeTags,
  type Category,
  type Contact,
  type DebtEntry,
  type Transaction,
  type TransactionKind,
  type TransactionSplit,
  type TuitionStudent,
  type Wallet,
} from '../../../shared/schema';

export type HistoryDateRangePreset = 'all' | 'today' | 'week' | 'month' | 'last_month' | 'custom';
export type WalletBudgetScope = 'all' | 'on_budget' | 'off_budget';
export type NecessityFilter = 'all' | 'essential' | 'want';

export interface HistoryFilters {
  query: string;
  dateRange: HistoryDateRangePreset;
  customStart: LocalDate | null;
  customEnd: LocalDate | null;
  kinds: TransactionKind[];
  categoryId: string | null;
  walletBudgetScope: WalletBudgetScope;
  walletId: string | null;
  necessity: NecessityFilter;
  tags: string[];
  minAmountPaisa: Paisa | null;
  maxAmountPaisa: Paisa | null;
}

export interface IndexedTransaction {
  transaction: Transaction;
  splits: TransactionSplit[];
  linkedFees: Transaction[];
  wallet: Wallet | undefined;
  targetWallet: Wallet | undefined;
  subCategory: Category | undefined;
  parentCategory: Category | undefined;
  student: TuitionStudent | undefined;
  debtEntry: DebtEntry | undefined;
  contact: Contact | undefined;
  /** Pre-computed union of header/split sub-category IDs AND their parent IDs. */
  categoryIds: Set<string>;
  /** Pre-computed union of necessities (from split lines when split). */
  necessities: Set<'essential' | 'want'>;
  /** Pre-computed union of normalized tags across header + split lines. */
  tagSet: Set<string>;
  absAmountPaisa: Paisa;
  /** Lowercased search haystack built once per snapshot change. */
  haystack: string;
  /** Lowercased haystack stripped of currency symbol and commas for fast numeric match. */
  numericTokens: string;
}

export interface HistorySearchIndex {
  items: IndexedTransaction[];
  walletById: Map<string, Wallet>;
  categoryById: Map<string, Category>;
  contactById: Map<string, Contact>;
  studentById: Map<string, TuitionStudent>;
  debtEntryById: Map<string, DebtEntry>;
  splitsByTxId: Map<string, TransactionSplit[]>;
  feesByParentId: Map<string, Transaction[]>;
  allTags: string[];
}

export interface HistoryDateGroup {
  date: LocalDate;
  spentPaisa: Paisa;
  incomePaisa: Paisa;
  items: IndexedTransaction[];
}

export interface HistorySummary {
  receiptCount: number;
  totalOutflowPaisa: Paisa;
  totalInflowPaisa: Paisa;
  outflowCount: number;
  inflowCount: number;
  transferTotalPaisa: Paisa;
  otherTotalPaisa: Paisa;
  averagePaisa: Paisa;
}

export interface HistoryFilterResult {
  groups: HistoryDateGroup[];
  summary: HistorySummary;
}

export interface DateRangeBounds {
  start: LocalDate | null;
  end: LocalDate | null;
}

const VALID_DATE_RANGES = new Set<HistoryDateRangePreset>([
  'all',
  'today',
  'week',
  'month',
  'last_month',
  'custom',
]);
const VALID_KINDS = new Set<string>(TRANSACTION_KINDS);
const VALID_BUDGET_SCOPES = new Set<WalletBudgetScope>(['all', 'on_budget', 'off_budget']);
const VALID_NECESSITIES = new Set<NecessityFilter>(['all', 'essential', 'want']);

function formatAmountSearchToken(absPaisa: Paisa): string {
  const whole = Math.floor(absPaisa / 100);
  const frac = absPaisa % 100;
  return frac === 0 ? String(whole) : `${String(whole)}.${String(frac).padStart(2, '0')}`;
}

export function createDefaultHistoryFilters(): HistoryFilters {
  return {
    query: '',
    dateRange: 'month',
    customStart: null,
    customEnd: null,
    kinds: [],
    categoryId: null,
    walletBudgetScope: 'all',
    walletId: null,
    necessity: 'all',
    tags: [],
    minAmountPaisa: null,
    maxAmountPaisa: null,
  };
}

export function countActiveHistoryFilters(filters: HistoryFilters): number {
  let count = 0;
  if (filters.dateRange !== 'month') count += 1;
  if (filters.kinds.length > 0) count += 1;
  if (filters.categoryId !== null) count += 1;
  if (filters.walletBudgetScope !== 'all') count += 1;
  if (filters.walletId !== null) count += 1;
  if (filters.necessity !== 'all') count += 1;
  if (filters.tags.length > 0) count += 1;
  if (filters.minAmountPaisa !== null || filters.maxAmountPaisa !== null) count += 1;
  return count;
}

function monthEndLocalDate(monthKey: MonthKey): LocalDate {
  return `${monthKey}-${String(daysInMonth(monthKey)).padStart(2, '0')}`;
}

export function resolveDateRangeBounds(
  preset: HistoryDateRangePreset,
  activeMonthKey: MonthKey,
  todayLocalDate: LocalDate,
  customStart: LocalDate | null,
  customEnd: LocalDate | null,
): DateRangeBounds {
  switch (preset) {
    case 'all':
      return { start: null, end: null };
    case 'today':
      return { start: todayLocalDate, end: todayLocalDate };
    case 'week': {
      const parts = todayLocalDate.split('-');
      const year = Number(parts[0]);
      const month = Number(parts[1]);
      const day = Number(parts[2]);
      const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      const isoDayOffset = utcDay === 0 ? 6 : utcDay - 1;
      const start = addDaysToLocalDate(todayLocalDate, -isoDayOffset);
      return { start, end: addDaysToLocalDate(start, 6) };
    }
    case 'month':
      return {
        start: `${activeMonthKey}-01`,
        end: monthEndLocalDate(activeMonthKey),
      };
    case 'last_month': {
      const prev = prevMonth(activeMonthKey);
      return {
        start: `${prev}-01`,
        end: monthEndLocalDate(prev),
      };
    }
    case 'custom': {
      const start = customStart !== null && isValidLocalDate(customStart) ? customStart : null;
      const end = customEnd !== null && isValidLocalDate(customEnd) ? customEnd : null;
      if (start !== null && end !== null && start > end) {
        return { start: end, end: start };
      }
      return { start, end };
    }
  }
}

function kindSearchLabel(kind: TransactionKind): string {
  switch (kind) {
    case 'expense':
      return 'expense';
    case 'income':
      return 'income';
    case 'transfer':
      return 'transfer';
    case 'balance_adjustment':
      return 'balance adjustment reconciliation';
    case 'debt_movement':
      return 'debt lending borrowing loan repayment receivable payable';
  }
}

/**
 * Builds O(1) lookup maps and pre-lowercased search haystacks once per snapshot change.
 */
export function buildHistorySearchIndex(snapshot: AccountingSnapshot): HistorySearchIndex {
  const walletById = new Map<string, Wallet>();
  for (const w of snapshot.wallets) {
    if (w.deletedAt === null) {
      walletById.set(w.id, w);
    }
  }

  const categoryById = new Map<string, Category>();
  for (const c of snapshot.categories) {
    if (c.deletedAt === null) {
      categoryById.set(c.id, c);
    }
  }

  const contactById = new Map<string, Contact>();
  for (const ct of snapshot.contacts) {
    if (ct.deletedAt === null) {
      contactById.set(ct.id, ct);
    }
  }

  const studentById = new Map<string, TuitionStudent>();
  for (const st of snapshot.tuitionStudents) {
    if (st.deletedAt === null) {
      studentById.set(st.id, st);
    }
  }

  const debtEntryById = new Map<string, DebtEntry>();
  for (const de of snapshot.debtEntries) {
    if (de.deletedAt === null) {
      debtEntryById.set(de.id, de);
    }
  }

  const splitsByTxId = new Map<string, TransactionSplit[]>();
  for (const sp of snapshot.transactionSplits) {
    if (sp.deletedAt !== null) {
      continue;
    }
    const list = splitsByTxId.get(sp.transactionId);
    if (list !== undefined) {
      list.push(sp);
    } else {
      splitsByTxId.set(sp.transactionId, [sp]);
    }
  }

  const feesByParentId = new Map<string, Transaction[]>();
  const activeTransactions: Transaction[] = [];
  for (const tx of snapshot.transactions) {
    if (tx.deletedAt !== null) {
      continue;
    }
    activeTransactions.push(tx);
    if (tx.linkedParentTransactionId !== null) {
      const list = feesByParentId.get(tx.linkedParentTransactionId);
      if (list !== undefined) {
        list.push(tx);
      } else {
        feesByParentId.set(tx.linkedParentTransactionId, [tx]);
      }
    }
  }

  const globalTags = new Set<string>();
  const items: IndexedTransaction[] = [];

  for (const tx of activeTransactions) {
    const splits = tx.isSplit ? (splitsByTxId.get(tx.id) ?? []) : [];
    const linkedFees = feesByParentId.get(tx.id) ?? [];
    const wallet = walletById.get(tx.walletId);
    const targetWallet = tx.targetWalletId !== null ? walletById.get(tx.targetWalletId) : undefined;
    const subCategory = tx.subCategoryId !== null ? categoryById.get(tx.subCategoryId) : undefined;
    const parentCategory =
      subCategory !== undefined && subCategory.parentId !== null
        ? categoryById.get(subCategory.parentId)
        : undefined;
    const student = tx.tuitionStudentId !== null ? studentById.get(tx.tuitionStudentId) : undefined;
    const debtEntry =
      tx.sourceDebtEntryId !== null ? debtEntryById.get(tx.sourceDebtEntryId) : undefined;
    const contact = debtEntry !== undefined ? contactById.get(debtEntry.contactId) : undefined;

    const categoryIds = new Set<string>();
    const necessities = new Set<'essential' | 'want'>();
    const tagSet = new Set<string>();
    const parts: string[] = [kindSearchLabel(tx.kind)];
    const amountTokens: string[] = [];

    const absAmountPaisa = Math.abs(tx.totalAmountPaisa);
    amountTokens.push(formatAmountSearchToken(absAmountPaisa));
    if (tx.totalAmountPaisa < 0) {
      amountTokens.push(`-${formatAmountSearchToken(absAmountPaisa)}`);
    }

    if (tx.note !== null) parts.push(tx.note);
    if (wallet !== undefined) parts.push(wallet.name);
    if (targetWallet !== undefined) parts.push(targetWallet.name);
    if (subCategory !== undefined) {
      categoryIds.add(subCategory.id);
      parts.push(subCategory.name);
    }
    if (parentCategory !== undefined) {
      categoryIds.add(parentCategory.id);
      parts.push(parentCategory.name);
    }
    if (student !== undefined) parts.push(student.name);
    if (contact !== undefined) parts.push(contact.name);
    if (debtEntry?.note !== null && debtEntry?.note !== undefined) parts.push(debtEntry.note);

    for (const tag of tx.tags) {
      tagSet.add(tag);
      globalTags.add(tag);
      parts.push(`#${tag}`);
    }

    if (tx.isSplit && splits.length > 0) {
      parts.push('split');
      for (const sp of splits) {
        necessities.add(sp.necessity);
        parts.push(sp.necessity);
        amountTokens.push(formatAmountSearchToken(Math.abs(sp.amountPaisa)));
        if (sp.note !== null) parts.push(sp.note);
        const spSub = categoryById.get(sp.subCategoryId);
        if (spSub !== undefined) {
          categoryIds.add(spSub.id);
          parts.push(spSub.name);
          if (spSub.parentId !== null) {
            categoryIds.add(spSub.parentId);
            const spParent = categoryById.get(spSub.parentId);
            if (spParent !== undefined) {
              parts.push(spParent.name);
            }
          }
        }
        for (const tag of sp.tags) {
          tagSet.add(tag);
          globalTags.add(tag);
          parts.push(`#${tag}`);
        }
      }
    } else if (tx.kind === 'expense' || tx.kind === 'income') {
      necessities.add(tx.necessity);
      parts.push(tx.necessity);
    }

    items.push({
      transaction: tx,
      splits,
      linkedFees,
      wallet,
      targetWallet,
      subCategory,
      parentCategory,
      student,
      debtEntry,
      contact,
      categoryIds,
      necessities,
      tagSet,
      absAmountPaisa,
      haystack: parts.join(' ').toLowerCase(),
      numericTokens: amountTokens.join(' '),
    });
  }

  // Pre-sort once descending by date, then intra-day occurredAt descending, then id.
  items.sort((a, b) => {
    if (a.transaction.date !== b.transaction.date) {
      return a.transaction.date < b.transaction.date ? 1 : -1;
    }
    if (a.transaction.occurredAt !== b.transaction.occurredAt) {
      return a.transaction.occurredAt < b.transaction.occurredAt ? 1 : -1;
    }
    return a.transaction.id < b.transaction.id ? 1 : a.transaction.id > b.transaction.id ? -1 : 0;
  });

  return {
    items,
    walletById,
    categoryById,
    contactById,
    studentById,
    debtEntryById,
    splitsByTxId,
    feesByParentId,
    allTags: [...globalTags].sort(),
  };
}

function matchesSearchQuery(
  item: IndexedTransaction,
  rawQueryLower: string,
  cleanNumericQuery: string,
  isTagQuery: boolean,
): boolean {
  if (isTagQuery) {
    const tagTerm = rawQueryLower.slice(1);
    if (tagTerm.length === 0) {
      return item.tagSet.size > 0;
    }
    if (item.tagSet.has(tagTerm)) {
      return true;
    }
    for (const tag of item.tagSet) {
      if (tag.includes(tagTerm)) {
        return true;
      }
    }
    return false;
  }
  if (item.haystack.includes(rawQueryLower)) {
    return true;
  }
  if (cleanNumericQuery.length > 0 && item.numericTokens.includes(cleanNumericQuery)) {
    return true;
  }
  return false;
}

/**
 * Single-pass combinable filter, live cashflow-pure summary, and date-grouped timeline.
 * Split-aware: Parent/Sub-Category, Necessity, and `#tags` filters inspect child
 * `transactionSplits` via `IndexedTransaction` pre-computed unions.
 */
export function filterAndGroupTransactions(
  index: HistorySearchIndex,
  filters: HistoryFilters,
  activeMonthKey: MonthKey,
  todayLocalDate: LocalDate,
  currencySymbol = '৳',
): HistoryFilterResult {
  const { start, end } = resolveDateRangeBounds(
    filters.dateRange,
    activeMonthKey,
    todayLocalDate,
    filters.customStart,
    filters.customEnd,
  );
  const kindSet = filters.kinds.length > 0 ? new Set(filters.kinds) : null;
  const requiredTags = filters.tags.length > 0 ? normalizeTags(filters.tags) : null;
  const rawQuery = filters.query.trim().toLowerCase();
  const hasQuery = rawQuery.length > 0;
  const isTagQuery = hasQuery && rawQuery.startsWith('#');
  const symbolLower = currencySymbol.toLowerCase();
  const strippedNumeric = hasQuery
    ? rawQuery.replaceAll(symbolLower, '').replaceAll(',', '').trim()
    : '';
  const cleanNumericQuery =
    strippedNumeric.length > 0 && /^-?\d+(?:\.\d+)?$/.test(strippedNumeric) ? strippedNumeric : '';

  const groups: HistoryDateGroup[] = [];
  let currentGroup: HistoryDateGroup | null = null;

  let receiptCount = 0;
  let totalOutflowPaisa = 0;
  let totalInflowPaisa = 0;
  let outflowCount = 0;
  let inflowCount = 0;
  let transferTotalPaisa = 0;
  let otherTotalPaisa = 0;

  for (let i = 0; i < index.items.length; i += 1) {
    const item = index.items[i];
    if (item === undefined) {
      continue;
    }
    const tx = item.transaction;

    if (start !== null && tx.date < start) {
      // Because items are pre-sorted descending by date, no later item can satisfy `>= start`.
      break;
    }
    if (end !== null && tx.date > end) {
      continue;
    }
    if (kindSet !== null && !kindSet.has(tx.kind)) {
      continue;
    }
    if (filters.categoryId !== null && !item.categoryIds.has(filters.categoryId)) {
      continue;
    }
    if (
      filters.walletId !== null &&
      tx.walletId !== filters.walletId &&
      tx.targetWalletId !== filters.walletId
    ) {
      continue;
    }
    if (filters.walletBudgetScope !== 'all') {
      const wantOnBudget = filters.walletBudgetScope === 'on_budget';
      const srcMatches = item.wallet !== undefined && item.wallet.isOnBudget === wantOnBudget;
      const dstMatches =
        item.targetWallet !== undefined && item.targetWallet.isOnBudget === wantOnBudget;
      if (!srcMatches && !dstMatches) {
        continue;
      }
    }
    if (filters.necessity !== 'all' && !item.necessities.has(filters.necessity)) {
      continue;
    }
    if (requiredTags !== null) {
      let hasAllTags = true;
      for (let t = 0; t < requiredTags.length; t += 1) {
        const tag = requiredTags[t];
        if (tag !== undefined && !item.tagSet.has(tag)) {
          hasAllTags = false;
          break;
        }
      }
      if (!hasAllTags) {
        continue;
      }
    }
    if (filters.minAmountPaisa !== null && item.absAmountPaisa < filters.minAmountPaisa) {
      continue;
    }
    if (filters.maxAmountPaisa !== null && item.absAmountPaisa > filters.maxAmountPaisa) {
      continue;
    }
    if (hasQuery && !matchesSearchQuery(item, rawQuery, cleanNumericQuery, isTagQuery)) {
      continue;
    }

    receiptCount += 1;
    if (currentGroup === null || currentGroup.date !== tx.date) {
      currentGroup = { date: tx.date, spentPaisa: 0, incomePaisa: 0, items: [] };
      groups.push(currentGroup);
    }
    currentGroup.items.push(item);

    if (tx.kind === 'expense') {
      totalOutflowPaisa += tx.totalAmountPaisa;
      outflowCount += 1;
      currentGroup.spentPaisa += tx.totalAmountPaisa;
    } else if (tx.kind === 'income') {
      totalInflowPaisa += tx.totalAmountPaisa;
      inflowCount += 1;
      currentGroup.incomePaisa += tx.totalAmountPaisa;
    } else if (tx.kind === 'transfer') {
      transferTotalPaisa += tx.totalAmountPaisa;
    } else {
      otherTotalPaisa += item.absAmountPaisa;
    }
  }

  const averagePaisa =
    outflowCount > 0
      ? dividePaisaHalfUp(totalOutflowPaisa, outflowCount)
      : inflowCount > 0
        ? dividePaisaHalfUp(totalInflowPaisa, inflowCount)
        : 0;

  return {
    groups,
    summary: {
      receiptCount,
      totalOutflowPaisa,
      totalInflowPaisa,
      outflowCount,
      inflowCount,
      transferTotalPaisa,
      otherTotalPaisa,
      averagePaisa,
    },
  };
}

function parseOptionalIntParam(raw: string | null): Paisa | null {
  if (raw === null || raw.trim().length === 0) {
    return null;
  }
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export function parseHistoryFiltersFromSearch(search: string): HistoryFilters {
  const params = new URLSearchParams(search);
  const defaults = createDefaultHistoryFilters();

  const rawRange = params.get('range') as HistoryDateRangePreset | null;
  const dateRange: HistoryDateRangePreset =
    rawRange !== null && VALID_DATE_RANGES.has(rawRange) ? rawRange : defaults.dateRange;

  const rawFrom = params.get('from');
  const rawTo = params.get('to');
  const rawKinds = params.get('kind');
  const kinds: TransactionKind[] =
    rawKinds !== null && rawKinds.length > 0
      ? rawKinds.split(',').filter((k): k is TransactionKind => VALID_KINDS.has(k))
      : [];

  const rawBudget = params.get('budget') as WalletBudgetScope | null;
  const walletBudgetScope: WalletBudgetScope =
    rawBudget !== null && VALID_BUDGET_SCOPES.has(rawBudget) ? rawBudget : 'all';

  const rawNec = params.get('nec') as NecessityFilter | null;
  const necessity: NecessityFilter =
    rawNec !== null && VALID_NECESSITIES.has(rawNec) ? rawNec : 'all';

  const rawTags = params.get('tags');
  const tags = rawTags !== null && rawTags.length > 0 ? normalizeTags(rawTags.split(',')) : [];

  return {
    query: params.get('q') ?? '',
    dateRange,
    customStart: rawFrom !== null && isValidLocalDate(rawFrom) ? rawFrom : null,
    customEnd: rawTo !== null && isValidLocalDate(rawTo) ? rawTo : null,
    kinds,
    categoryId: params.get('cat') || null,
    walletBudgetScope,
    walletId: params.get('wallet') || null,
    necessity,
    tags,
    minAmountPaisa: parseOptionalIntParam(params.get('min')),
    maxAmountPaisa: parseOptionalIntParam(params.get('max')),
  };
}

export function serializeHistoryFiltersToSearch(
  filters: HistoryFilters,
  existingSearch: string,
): string {
  const params = new URLSearchParams(existingSearch);
  const setOrDelete = (key: string, value: string | null) => {
    if (value === null || value.length === 0) {
      params.delete(key);
    } else {
      params.set(key, value);
    }
  };

  setOrDelete('q', filters.query.trim());
  setOrDelete('range', filters.dateRange === 'month' ? null : filters.dateRange);
  setOrDelete('from', filters.dateRange === 'custom' ? filters.customStart : null);
  setOrDelete('to', filters.dateRange === 'custom' ? filters.customEnd : null);
  setOrDelete('kind', filters.kinds.length > 0 ? filters.kinds.join(',') : null);
  setOrDelete('cat', filters.categoryId);
  setOrDelete('budget', filters.walletBudgetScope === 'all' ? null : filters.walletBudgetScope);
  setOrDelete('wallet', filters.walletId);
  setOrDelete('nec', filters.necessity === 'all' ? null : filters.necessity);
  setOrDelete('tags', filters.tags.length > 0 ? filters.tags.join(',') : null);
  setOrDelete('min', filters.minAmountPaisa !== null ? String(filters.minAmountPaisa) : null);
  setOrDelete('max', filters.maxAmountPaisa !== null ? String(filters.maxAmountPaisa) : null);

  const qs = params.toString();
  return qs.length > 0 ? `?${qs}` : '';
}

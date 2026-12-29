import { clampDayToMonth, compareMonthKeys, type LocalDate, type MonthKey } from '../calendar';
import {
  DEFAULT_INCLUDE_DIRECT_REPAYMENTS_IN_MONTHLY_SAVINGS,
  DEFAULT_MICRO_LEAKAGE_MODE,
  DEFAULT_MICRO_LEAKAGE_PAISA,
} from '../constants';
import { divBigIntHalfUp } from '../money';
import type {
  Category,
  CategoryReallocation,
  Contact,
  DebtEntry,
  MonthlyGoal,
  RecurringOccurrence,
  RecurringRule,
  SavingsGoal,
  Transaction,
  TransactionSplit,
  TuitionStudent,
  Wallet,
} from '../schema';
import type {
  AccountingPreferencesInput,
  AccountingSnapshot,
  BalanceAsOf,
  ExpandedExpenseLine,
} from './types';

export interface NormalizedSnapshot {
  readonly wallets: readonly Wallet[];
  readonly walletsById: ReadonlyMap<string, Wallet>;
  readonly categories: readonly Category[];
  readonly categoriesById: ReadonlyMap<string, Category>;
  readonly transactions: readonly Transaction[];
  readonly transactionSplits: readonly TransactionSplit[];
  readonly splitsByTxId: ReadonlyMap<string, readonly TransactionSplit[]>;
  readonly recurringRules: readonly RecurringRule[];
  readonly rulesById: ReadonlyMap<string, RecurringRule>;
  readonly recurringOccurrences: readonly RecurringOccurrence[];
  readonly tuitionStudents: readonly TuitionStudent[];
  readonly contacts: readonly Contact[];
  readonly contactsById: ReadonlyMap<string, Contact>;
  readonly debtEntries: readonly DebtEntry[];
  readonly debtEntriesById: ReadonlyMap<string, DebtEntry>;
  readonly monthlyGoalsByMonth: ReadonlyMap<MonthKey, MonthlyGoal>;
  readonly savingsGoals: readonly SavingsGoal[];
  readonly categoryReallocations: readonly CategoryReallocation[];
  readonly preferences: AccountingPreferencesInput;
  readonly earliestMonthKey: MonthKey | null;
}

export function monthOf(localDate: LocalDate): MonthKey {
  return localDate.slice(0, 7);
}

export function monthEndDate(monthKey: MonthKey): LocalDate {
  return clampDayToMonth(monthKey, 31);
}

/**
 * Deterministic locale-independent string comparator for ISO dates, timestamps, and IDs.
 */
export function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function resolveAsOfDate(asOf: BalanceAsOf): LocalDate {
  return asOf.kind === 'month' ? monthEndDate(asOf.monthKey) : asOf.localDate;
}

/**
 * Exact BigInt division rounded half-up to 2 decimal places as a JS number,
 * normalizing `-0` to `0`.
 */
export function ratioToRoundedNumber(numerator: bigint, denominator: bigint): number {
  if (denominator === 0n) {
    return 0;
  }
  const scaled = divBigIntHalfUp(numerator * 100n, denominator);
  const result = Number(scaled) / 100;
  return Object.is(result, -0) ? 0 : result;
}

/**
 * Computes `numerator / denominator * 100` rounded half-up to 2 decimal places
 * via exact BigInt arithmetic.
 */
export function percentRatio(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) {
    return 0;
  }
  return ratioToRoundedNumber(numerator * 100n, denominator);
}

/**
 * Exact BigInt ceiling division for non-negative values (`ceil(num / den)`).
 */
export function ceilDivBigInt(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new RangeError('Denominator must be positive.');
  }
  if (numerator <= 0n) {
    return 0n;
  }
  return (numerator + denominator - 1n) / denominator;
}

/**
 * Expands a single active `expense` transaction into receipt line items.
 * Split receipts emit their active child splits; non-split receipts emit 1 line.
 */
export function expandExpenseLines(
  tx: Transaction,
  splitsByTxId: ReadonlyMap<string, readonly TransactionSplit[]>,
): ExpandedExpenseLine[] {
  if (tx.kind !== 'expense') {
    return [];
  }
  if (tx.isSplit) {
    const splits = splitsByTxId.get(tx.id) ?? [];
    return splits.map((split) => ({
      transactionId: tx.id,
      splitId: split.id,
      date: tx.date,
      walletId: tx.walletId,
      subCategoryId: split.subCategoryId,
      amountPaisa: split.amountPaisa,
      necessity: split.necessity,
      tags: split.tags,
      note: split.note,
    }));
  }
  return [
    {
      transactionId: tx.id,
      splitId: null,
      date: tx.date,
      walletId: tx.walletId,
      subCategoryId: tx.subCategoryId,
      amountPaisa: tx.totalAmountPaisa,
      necessity: tx.necessity,
      tags: tx.tags,
      note: tx.note,
    },
  ];
}

export function normalizeSnapshot(snapshot: AccountingSnapshot): NormalizedSnapshot {
  const wallets = snapshot.wallets.filter((w) => w.deletedAt === null);
  const walletsById = new Map<string, Wallet>(wallets.map((w) => [w.id, w]));

  const categories = snapshot.categories.filter((c) => c.deletedAt === null);
  const categoriesById = new Map<string, Category>(categories.map((c) => [c.id, c]));

  const transactions = snapshot.transactions.filter((t) => t.deletedAt === null);

  const transactionSplits = snapshot.transactionSplits.filter((s) => s.deletedAt === null);
  const splitsMap = new Map<string, TransactionSplit[]>();
  for (const split of transactionSplits) {
    const existing = splitsMap.get(split.transactionId);
    if (existing) {
      existing.push(split);
    } else {
      splitsMap.set(split.transactionId, [split]);
    }
  }

  const recurringRules = snapshot.recurringRules.filter((r) => r.deletedAt === null);
  const rulesById = new Map<string, RecurringRule>(recurringRules.map((r) => [r.id, r]));

  const recurringOccurrences = snapshot.recurringOccurrences.filter((o) => o.deletedAt === null);
  const tuitionStudents = snapshot.tuitionStudents.filter((s) => s.deletedAt === null);

  const contacts = snapshot.contacts.filter((c) => c.deletedAt === null);
  const contactsById = new Map<string, Contact>(contacts.map((c) => [c.id, c]));

  const debtEntries = snapshot.debtEntries.filter((d) => d.deletedAt === null);
  const debtEntriesById = new Map<string, DebtEntry>(debtEntries.map((d) => [d.id, d]));

  const monthlyGoalsByMonth = new Map<MonthKey, MonthlyGoal>();
  for (const goal of snapshot.monthlyGoals) {
    if (goal.deletedAt === null) {
      monthlyGoalsByMonth.set(goal.monthKey, goal);
    }
  }

  const savingsGoals = snapshot.savingsGoals.filter((g) => g.deletedAt === null);
  const categoryReallocations = snapshot.categoryReallocations.filter((r) => r.deletedAt === null);

  let earliestMonthKey: MonthKey | null = null;
  const considerMonth = (monthKey: MonthKey) => {
    if (earliestMonthKey === null || compareMonthKeys(monthKey, earliestMonthKey) < 0) {
      earliestMonthKey = monthKey;
    }
  };
  for (const wallet of wallets) {
    considerMonth(monthOf(wallet.openingEffectiveDate));
  }
  for (const tx of transactions) {
    considerMonth(monthOf(tx.date));
  }

  const preferences: AccountingPreferencesInput = {
    microLeakageThresholdPaisa:
      snapshot.preferences?.microLeakageThresholdPaisa ?? DEFAULT_MICRO_LEAKAGE_PAISA,
    microLeakageMode: snapshot.preferences?.microLeakageMode ?? DEFAULT_MICRO_LEAKAGE_MODE,
    includeDirectRepaymentsInMonthlySavings:
      snapshot.preferences?.includeDirectRepaymentsInMonthlySavings ??
      DEFAULT_INCLUDE_DIRECT_REPAYMENTS_IN_MONTHLY_SAVINGS,
  };

  return {
    wallets,
    walletsById,
    categories,
    categoriesById,
    transactions,
    transactionSplits,
    splitsByTxId: splitsMap,
    recurringRules,
    rulesById,
    recurringOccurrences,
    tuitionStudents,
    contacts,
    contactsById,
    debtEntries,
    debtEntriesById,
    monthlyGoalsByMonth,
    savingsGoals,
    categoryReallocations,
    preferences,
    earliestMonthKey,
  };
}

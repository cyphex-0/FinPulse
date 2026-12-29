import { useLiveQuery } from 'dexie-react-hooks';
import type { AccountingSnapshot } from '../../shared/accounting/types';
import type { MonthKey } from '../../shared/calendar';
import { APP_PREFERENCES_SINGLETON_ID } from '../../shared/constants';
import type {
  Category,
  CategoryReallocation,
  Contact,
  DebtEntry,
  MonthlyGoal,
  QuickTemplate,
  RecurringOccurrence,
  RecurringRule,
  SavingsGoal,
  Transaction,
  TransactionSplit,
  TuitionStudent,
  Wallet,
} from '../../shared/schema';
import { getAppDb } from '../storage/local-state';

export interface LiveQueryState<T> {
  data: T;
  isLoaded: boolean;
}

const EMPTY_WALLETS: readonly Wallet[] = [];
const EMPTY_CATEGORIES: readonly Category[] = [];
const EMPTY_TRANSACTIONS: readonly Transaction[] = [];
const EMPTY_SPLITS: readonly TransactionSplit[] = [];
const EMPTY_TEMPLATES: readonly QuickTemplate[] = [];
const EMPTY_REALLOCATIONS: readonly CategoryReallocation[] = [];
const EMPTY_TUITION_STUDENTS: readonly TuitionStudent[] = [];
const EMPTY_CONTACTS: readonly Contact[] = [];
const EMPTY_DEBT_ENTRIES: readonly DebtEntry[] = [];
const EMPTY_RECURRING_RULES: readonly RecurringRule[] = [];
const EMPTY_RECURRING_OCCURRENCES: readonly RecurringOccurrence[] = [];
const EMPTY_MONTHLY_GOALS: readonly MonthlyGoal[] = [];
const EMPTY_SAVINGS_GOALS: readonly SavingsGoal[] = [];

const EMPTY_SNAPSHOT: AccountingSnapshot = {
  wallets: [],
  categories: [],
  transactions: [],
  transactionSplits: [],
  recurringRules: [],
  recurringOccurrences: [],
  tuitionStudents: [],
  contacts: [],
  debtEntries: [],
  monthlyGoals: [],
  savingsGoals: [],
  categoryReallocations: [],
};

export function useWallets(): LiveQueryState<readonly Wallet[]> {
  const db = getAppDb();
  const rows = useLiveQuery(() => db.wallets.toArray(), [db]);
  if (rows === undefined) {
    return { data: EMPTY_WALLETS, isLoaded: false };
  }
  return {
    data: rows.filter((w) => w.deletedAt === null).sort((a, b) => a.sortOrder - b.sortOrder),
    isLoaded: true,
  };
}

export function useCategories(): LiveQueryState<readonly Category[]> {
  const db = getAppDb();
  const rows = useLiveQuery(() => db.categories.toArray(), [db]);
  if (rows === undefined) {
    return { data: EMPTY_CATEGORIES, isLoaded: false };
  }
  return {
    data: rows.filter((c) => c.deletedAt === null).sort((a, b) => a.sortOrder - b.sortOrder),
    isLoaded: true,
  };
}

export function useTransactions(): LiveQueryState<readonly Transaction[]> {
  const db = getAppDb();
  const rows = useLiveQuery(() => db.transactions.toArray(), [db]);
  if (rows === undefined) {
    return { data: EMPTY_TRANSACTIONS, isLoaded: false };
  }
  return {
    data: rows.filter((t) => t.deletedAt === null),
    isLoaded: true,
  };
}

export function useTransactionSplits(): LiveQueryState<readonly TransactionSplit[]> {
  const db = getAppDb();
  const rows = useLiveQuery(() => db.transactionSplits.toArray(), [db]);
  if (rows === undefined) {
    return { data: EMPTY_SPLITS, isLoaded: false };
  }
  return {
    data: rows.filter((s) => s.deletedAt === null),
    isLoaded: true,
  };
}

export function useQuickTemplates(): LiveQueryState<readonly QuickTemplate[]> {
  const db = getAppDb();
  const rows = useLiveQuery(() => db.quickTemplates.toArray(), [db]);
  if (rows === undefined) {
    return { data: EMPTY_TEMPLATES, isLoaded: false };
  }
  return {
    data: rows.filter((t) => t.deletedAt === null).sort((a, b) => a.sortOrder - b.sortOrder),
    isLoaded: true,
  };
}

export function useTuitionStudents(): LiveQueryState<readonly TuitionStudent[]> {
  const db = getAppDb();
  const rows = useLiveQuery(() => db.tuitionStudents.toArray(), [db]);
  if (rows === undefined) {
    return { data: EMPTY_TUITION_STUDENTS, isLoaded: false };
  }
  return {
    data: rows
      .filter((s) => s.deletedAt === null)
      .sort((a, b) => a.expectedSalaryDay - b.expectedSalaryDay || a.name.localeCompare(b.name)),
    isLoaded: true,
  };
}

export function useContacts(): LiveQueryState<readonly Contact[]> {
  const db = getAppDb();
  const rows = useLiveQuery(() => db.contacts.toArray(), [db]);
  if (rows === undefined) {
    return { data: EMPTY_CONTACTS, isLoaded: false };
  }
  return {
    data: rows.filter((c) => c.deletedAt === null).sort((a, b) => a.name.localeCompare(b.name)),
    isLoaded: true,
  };
}

export function useDebtEntries(): LiveQueryState<readonly DebtEntry[]> {
  const db = getAppDb();
  const rows = useLiveQuery(() => db.debtEntries.toArray(), [db]);
  if (rows === undefined) {
    return { data: EMPTY_DEBT_ENTRIES, isLoaded: false };
  }
  return {
    data: rows.filter((d) => d.deletedAt === null),
    isLoaded: true,
  };
}

export function useCategoryReallocations(
  monthKey: MonthKey,
): LiveQueryState<readonly CategoryReallocation[]> {
  const db = getAppDb();
  const rows = useLiveQuery(
    () => db.categoryReallocations.where('monthKey').equals(monthKey).toArray(),
    [db, monthKey],
  );
  if (rows === undefined) {
    return { data: EMPTY_REALLOCATIONS, isLoaded: false };
  }
  return {
    data: rows.filter((r) => r.deletedAt === null),
    isLoaded: true,
  };
}

export function useMonthlyGoal(monthKey: MonthKey): LiveQueryState<MonthlyGoal | null> {
  const db = getAppDb();
  const row = useLiveQuery(async () => {
    const found = await db.monthlyGoals.where('monthKey').equals(monthKey).first();
    return found !== undefined && found.deletedAt === null ? found : null;
  }, [db, monthKey]);
  if (row === undefined) {
    return { data: null, isLoaded: false };
  }
  return { data: row, isLoaded: true };
}

export function useMonthlyGoals(): LiveQueryState<readonly MonthlyGoal[]> {
  const db = getAppDb();
  const rows = useLiveQuery(() => db.monthlyGoals.toArray(), [db]);
  if (rows === undefined) {
    return { data: EMPTY_MONTHLY_GOALS, isLoaded: false };
  }
  return {
    data: rows.filter((g) => g.deletedAt === null),
    isLoaded: true,
  };
}

export function useRecurringRules(): LiveQueryState<readonly RecurringRule[]> {
  const db = getAppDb();
  const rows = useLiveQuery(() => db.recurringRules.toArray(), [db]);
  if (rows === undefined) {
    return { data: EMPTY_RECURRING_RULES, isLoaded: false };
  }
  return {
    data: rows.filter((r) => r.deletedAt === null).sort((a, b) => a.title.localeCompare(b.title)),
    isLoaded: true,
  };
}

export function useRecurringOccurrences(): LiveQueryState<readonly RecurringOccurrence[]> {
  const db = getAppDb();
  const rows = useLiveQuery(() => db.recurringOccurrences.toArray(), [db]);
  if (rows === undefined) {
    return { data: EMPTY_RECURRING_OCCURRENCES, isLoaded: false };
  }
  return {
    data: rows.filter((o) => o.deletedAt === null),
    isLoaded: true,
  };
}

export function useSavingsGoals(): LiveQueryState<readonly SavingsGoal[]> {
  const db = getAppDb();
  const rows = useLiveQuery(() => db.savingsGoals.toArray(), [db]);
  if (rows === undefined) {
    return { data: EMPTY_SAVINGS_GOALS, isLoaded: false };
  }
  return {
    data: rows
      .filter((g) => g.deletedAt === null)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    isLoaded: true,
  };
}

export function useAccountingSnapshot(): LiveQueryState<AccountingSnapshot> {
  const db = getAppDb();
  const snap = useLiveQuery(async (): Promise<AccountingSnapshot> => {
    const [
      wallets,
      categories,
      transactions,
      transactionSplits,
      recurringRules,
      recurringOccurrences,
      tuitionStudents,
      contacts,
      debtEntries,
      monthlyGoals,
      savingsGoals,
      categoryReallocations,
      appPrefs,
    ] = await Promise.all([
      db.wallets.toArray(),
      db.categories.toArray(),
      db.transactions.toArray(),
      db.transactionSplits.toArray(),
      db.recurringRules.toArray(),
      db.recurringOccurrences.toArray(),
      db.tuitionStudents.toArray(),
      db.contacts.toArray(),
      db.debtEntries.toArray(),
      db.monthlyGoals.toArray(),
      db.savingsGoals.toArray(),
      db.categoryReallocations.toArray(),
      db.appPreferences.get(APP_PREFERENCES_SINGLETON_ID),
    ]);
    return {
      wallets,
      categories,
      transactions,
      transactionSplits,
      recurringRules,
      recurringOccurrences,
      tuitionStudents,
      contacts,
      debtEntries,
      monthlyGoals,
      savingsGoals,
      categoryReallocations,
      ...(appPrefs !== undefined && appPrefs.deletedAt === null
        ? {
            preferences: {
              microLeakageThresholdPaisa: appPrefs.microLeakageThresholdPaisa,
              microLeakageMode: appPrefs.microLeakageMode,
              includeDirectRepaymentsInMonthlySavings:
                appPrefs.includeDirectRepaymentsInMonthlySavings,
            },
          }
        : {}),
    };
  }, [db]);

  if (snap === undefined) {
    return { data: EMPTY_SNAPSHOT, isLoaded: false };
  }
  return { data: snap, isLoaded: true };
}

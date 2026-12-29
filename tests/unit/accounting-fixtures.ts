import type { AccountingSnapshot } from '../../src/shared/accounting/types.ts';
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
} from '../../src/shared/schema.ts';

const DEFAULT_TS = '2026-01-01T00:00:00.000Z';
const DEFAULT_DEVICE = 'dev-test-1';

function envelope(id: string, deletedAt: string | null = null) {
  return {
    id,
    createdAt: DEFAULT_TS,
    updatedAt: DEFAULT_TS,
    deletedAt,
    deviceId: DEFAULT_DEVICE,
    syncSeq: 0,
  };
}

export function makeWallet(overrides: Partial<Wallet> & { id: string; name: string }): Wallet {
  return {
    ...envelope(overrides.id, overrides.deletedAt ?? null),
    icon: 'wallet',
    color: '#10b981',
    sortOrder: 0,
    isOnBudget: true,
    containerType: 'spending',
    isDefault: false,
    openingBalancePaisa: 0,
    openingEffectiveDate: '2026-01-01',
    isArchived: false,
    ...overrides,
  };
}

export function makeCategory(
  overrides: Partial<Category> & { id: string; name: string },
): Category {
  return {
    ...envelope(overrides.id, overrides.deletedAt ?? null),
    parentId: null,
    role: 'expense',
    icon: 'circle',
    color: '#64748b',
    sortOrder: 0,
    monthlyCapPaisa: null,
    pinToHome: false,
    isArchived: false,
    ...overrides,
  };
}

export function makeTx(
  overrides: Partial<Transaction> & {
    id: string;
    kind: Transaction['kind'];
    date: string;
    totalAmountPaisa: number;
    walletId: string;
  },
): Transaction {
  return {
    ...envelope(overrides.id, overrides.deletedAt ?? null),
    occurredAt: `${overrides.date}T10:00:00.000Z`,
    targetWalletId: null,
    linkedParentTransactionId: null,
    subCategoryId:
      overrides.kind === 'expense' || overrides.kind === 'income'
        ? overrides.isSplit
          ? null
          : (overrides.subCategoryId ?? 'sub-default')
        : null,
    isSplit: false,
    necessity: 'essential',
    tags: [],
    note: null,
    tuitionStudentId: null,
    recurringRuleId: null,
    recurringCycleKey: null,
    sourceDebtEntryId: null,
    ...overrides,
  };
}

export function makeSplit(
  overrides: Partial<TransactionSplit> & {
    id: string;
    transactionId: string;
    subCategoryId: string;
    amountPaisa: number;
  },
): TransactionSplit {
  return {
    ...envelope(overrides.id, overrides.deletedAt ?? null),
    necessity: 'essential',
    tags: [],
    note: null,
    ...overrides,
  };
}

export function makeRule(
  overrides: Partial<RecurringRule> & {
    id: string;
    title: string;
    amountPaisa: number;
    subCategoryId: string;
    defaultWalletId: string;
    frequency: RecurringRule['frequency'];
    dueDay: number;
    anchorDate: string;
  },
): RecurringRule {
  return {
    ...envelope(overrides.id, overrides.deletedAt ?? null),
    mode: 'reserve_manual',
    isPaused: false,
    necessity: 'essential',
    tags: [],
    note: null,
    ...overrides,
  };
}

export function makeOccurrence(
  overrides: Partial<RecurringOccurrence> & {
    id: string;
    ruleId: string;
    cycleKey: string;
    scheduledDate: string;
    status: RecurringOccurrence['status'];
  },
): RecurringOccurrence {
  return {
    ...envelope(overrides.id, overrides.deletedAt ?? null),
    actualAmountPaisa: null,
    linkedTransactionId: null,
    ...overrides,
  };
}

export function makeStudent(
  overrides: Partial<TuitionStudent> & {
    id: string;
    name: string;
    monthlyFeePaisa: number;
  },
): TuitionStudent {
  return {
    ...envelope(overrides.id, overrides.deletedAt ?? null),
    expectedSalaryDay: 5,
    defaultWalletId: null,
    isArchived: false,
    archivedFromMonth: null,
    note: null,
    ...overrides,
  };
}

export function makeContact(
  overrides: Partial<Contact> & {
    id: string;
    name: string;
    direction: Contact['direction'];
  },
): Contact {
  return {
    ...envelope(overrides.id, overrides.deletedAt ?? null),
    dueDate: null,
    note: null,
    isArchived: false,
    ...overrides,
  };
}

export function makeDebtEntry(
  overrides: Partial<DebtEntry> & {
    id: string;
    contactId: string;
    eventType: DebtEntry['eventType'];
    amountPaisa: number;
    date: string;
  },
): DebtEntry {
  return {
    ...envelope(overrides.id, overrides.deletedAt ?? null),
    walletId: null,
    linkedTransactionId: null,
    countsTowardMonthlySavings: null,
    note: null,
    ...overrides,
  };
}

export function makeMonthlyGoal(
  overrides: Partial<MonthlyGoal> & {
    id: string;
    monthKey: string;
  },
): MonthlyGoal {
  return {
    ...envelope(overrides.id, overrides.deletedAt ?? null),
    baseSpendingLimitPaisa: null,
    savingsTargetPaisa: null,
    neutralizationMode: 'none',
    manualPartialNeutralizePaisa: null,
    reviewCompletedAt: null,
    ...overrides,
  };
}

export function makeSavingsGoal(
  overrides: Partial<SavingsGoal> & {
    id: string;
    name: string;
    targetAmountPaisa: number;
    allocatedAmountPaisa: number;
  },
): SavingsGoal {
  return {
    ...envelope(overrides.id, overrides.deletedAt ?? null),
    targetDate: null,
    icon: 'piggy-bank',
    color: '#10b981',
    sortOrder: 0,
    isArchived: false,
    ...overrides,
  };
}

export function makeReallocation(
  overrides: Partial<CategoryReallocation> & {
    id: string;
    monthKey: string;
    fromSubCategoryId: string;
    toSubCategoryId: string;
    amountPaisa: number;
  },
): CategoryReallocation {
  return {
    ...envelope(overrides.id, overrides.deletedAt ?? null),
    note: null,
    ...overrides,
  };
}

export function makeSnapshot(overrides: Partial<AccountingSnapshot> = {}): AccountingSnapshot {
  return {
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
    ...overrides,
  };
}

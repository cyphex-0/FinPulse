import 'fake-indexeddb/auto';
import { beforeAll, expect, test } from 'vitest';
import { createFinPulseDb } from '../../src/client/db/index.ts';
import {
  buildHistorySearchIndex,
  createDefaultHistoryFilters,
  filterAndGroupTransactions,
} from '../../src/client/features/history/history-filter.ts';
import { computeFullAccountingState } from '../../src/shared/accounting/index.ts';
import type { AccountingSnapshot } from '../../src/shared/accounting/types.ts';
import type {
  Category,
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

const BASE = {
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2026-12-30T00:00:00.000Z',
  deletedAt: null,
  deviceId: 'bench-dev',
  syncSeq: 0,
};

function buildMultiYear5000Snapshot(): AccountingSnapshot {
  const wallets: Wallet[] = [
    {
      ...BASE,
      id: 'w-cash',
      name: 'মানিব্যাগ',
      icon: 'wallet',
      color: '#10b981',
      sortOrder: 0,
      isOnBudget: true,
      containerType: 'spending',
      isDefault: true,
      openingBalancePaisa: 500000,
      openingEffectiveDate: '2024-01-01',
      isArchived: false,
    },
    {
      ...BASE,
      id: 'w-bkash',
      name: 'বিকাশ',
      icon: 'smartphone',
      color: '#ec4899',
      sortOrder: 1,
      isOnBudget: true,
      containerType: 'spending',
      isDefault: false,
      openingBalancePaisa: 300000,
      openingEffectiveDate: '2024-01-01',
      isArchived: false,
    },
    {
      ...BASE,
      id: 'w-savings',
      name: 'Savings Wallet',
      icon: 'piggy-bank',
      color: '#059669',
      sortOrder: 2,
      isOnBudget: false,
      containerType: 'savings',
      isDefault: false,
      openingBalancePaisa: 4700000,
      openingEffectiveDate: '2024-01-01',
      isArchived: false,
    },
    {
      ...BASE,
      id: 'w-invest',
      name: 'DPS Fund',
      icon: 'trending-up',
      color: '#3b82f6',
      sortOrder: 3,
      isOnBudget: false,
      containerType: 'investment',
      isDefault: false,
      openingBalancePaisa: 1200000,
      openingEffectiveDate: '2024-06-01',
      isArchived: false,
    },
  ];

  const categories: Category[] = [
    {
      ...BASE,
      id: 'c-gen',
      name: 'General',
      parentId: null,
      role: 'expense',
      icon: 'folder',
      color: '#64748b',
      sortOrder: 0,
      monthlyCapPaisa: null,
      pinToHome: false,
      isArchived: false,
    },
    {
      ...BASE,
      id: 'c-transport',
      name: 'Transport',
      parentId: 'c-gen',
      role: 'expense',
      icon: 'bus',
      color: '#0ea5e9',
      sortOrder: 0,
      monthlyCapPaisa: 250000,
      pinToHome: true,
      isArchived: false,
    },
    {
      ...BASE,
      id: 'c-food',
      name: 'Food',
      parentId: 'c-gen',
      role: 'expense',
      icon: 'utensils',
      color: '#f97316',
      sortOrder: 1,
      monthlyCapPaisa: 600000,
      pinToHome: true,
      isArchived: false,
    },
    {
      ...BASE,
      id: 'c-personal',
      name: 'Personal Care',
      parentId: 'c-gen',
      role: 'expense',
      icon: 'sparkles',
      color: '#ec4899',
      sortOrder: 2,
      monthlyCapPaisa: 150000,
      pinToHome: false,
      isArchived: false,
    },
    {
      ...BASE,
      id: 'c-inc',
      name: 'Income',
      parentId: null,
      role: 'income',
      icon: 'trending-up',
      color: '#10b981',
      sortOrder: 1,
      monthlyCapPaisa: null,
      pinToHome: false,
      isArchived: false,
    },
    {
      ...BASE,
      id: 'c-tuition',
      name: 'Tuition',
      parentId: 'c-inc',
      role: 'income',
      icon: 'graduation-cap',
      color: '#10b981',
      sortOrder: 0,
      monthlyCapPaisa: null,
      pinToHome: false,
      isArchived: false,
    },
  ];

  const contacts: Contact[] = [
    {
      ...BASE,
      id: 'ct-1',
      name: 'Rahim',
      direction: 'receivable',
      dueDate: null,
      note: null,
      isArchived: false,
    },
  ];

  const tuitionStudents: TuitionStudent[] = [
    {
      ...BASE,
      id: 'st-1',
      name: 'Amina',
      monthlyFeePaisa: 500000,
      expectedSalaryDay: 5,
      defaultWalletId: 'w-cash',
      isArchived: false,
      archivedFromMonth: null,
      note: null,
    },
  ];

  const recurringRules: RecurringRule[] = [
    {
      ...BASE,
      id: 'rule-wifi',
      title: 'Wi-Fi',
      amountPaisa: 100000,
      subCategoryId: 'c-food',
      defaultWalletId: 'w-bkash',
      frequency: 'monthly',
      dueDay: 10,
      anchorDate: '2024-01-10',
      mode: 'reserve_manual',
      isPaused: false,
      necessity: 'essential',
      tags: ['fixed'],
      note: null,
    },
  ];

  const savingsGoals: SavingsGoal[] = [
    {
      ...BASE,
      id: 'sg-1',
      name: 'Emergency Fund',
      targetAmountPaisa: 10000000,
      allocatedAmountPaisa: 3000000,
      targetDate: '2027-12-31',
      icon: 'shield',
      color: '#10b981',
      sortOrder: 0,
      isArchived: false,
    },
  ];

  const monthlyGoals: MonthlyGoal[] = [];
  const years = [2024, 2025, 2026];
  for (const year of years) {
    for (let m = 1; m <= 12; m += 1) {
      const monthKey = `${String(year)}-${String(m).padStart(2, '0')}`;
      monthlyGoals.push({
        ...BASE,
        id: `mg-${monthKey}`,
        monthKey,
        baseSpendingLimitPaisa: 1500000,
        savingsTargetPaisa: 500000,
        neutralizationMode: 'none',
        manualPartialNeutralizePaisa: null,
        reviewCompletedAt: null,
      });
    }
  }

  const debtEntries: DebtEntry[] = [];
  const recurringOccurrences: RecurringOccurrence[] = [];
  const transactions: Transaction[] = [];
  const transactionSplits: TransactionSplit[] = [];

  for (let i = 0; i < 5000; i += 1) {
    const year = years[i % 3] ?? 2026;
    const month = String((i % 12) + 1).padStart(2, '0');
    const day = String((i % 28) + 1).padStart(2, '0');
    const date = `${String(year)}-${month}-${day}`;
    const occurredAt = `${date}T${String(i % 24).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00.000Z`;
    const isSplit = i % 10 === 0;
    const isTransfer = !isSplit && i % 25 === 0;
    const isIncome = !isSplit && !isTransfer && i % 12 === 0;
    const id = `tx-${String(i).padStart(5, '0')}`;

    transactions.push({
      ...BASE,
      id,
      kind: isTransfer ? 'transfer' : isIncome ? 'income' : 'expense',
      date,
      occurredAt,
      totalAmountPaisa: isSplit ? 80000 : isTransfer ? 50000 : ((i % 20) + 1) * 1500,
      walletId: i % 3 === 0 ? 'w-bkash' : 'w-cash',
      targetWalletId: isTransfer ? (i % 50 === 0 ? 'w-invest' : 'w-savings') : null,
      linkedParentTransactionId: null,
      subCategoryId:
        isSplit || isTransfer
          ? null
          : isIncome
            ? 'c-tuition'
            : i % 2 === 0
              ? 'c-transport'
              : 'c-food',
      isSplit,
      necessity: i % 4 === 0 ? 'want' : 'essential',
      tags: i % 5 === 0 ? ['cox-bazar', 'trip'] : ['daily'],
      note: isSplit ? `Supermarket receipt ${String(i)}` : `Entry ${String(i)}`,
      tuitionStudentId: isIncome ? 'st-1' : null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    });

    if (isSplit) {
      transactionSplits.push(
        {
          ...BASE,
          id: `sp-${String(i)}-a`,
          transactionId: id,
          subCategoryId: 'c-food',
          amountPaisa: 50000,
          necessity: 'essential',
          tags: ['kitchen'],
          note: 'Rice',
        },
        {
          ...BASE,
          id: `sp-${String(i)}-b`,
          transactionId: id,
          subCategoryId: 'c-personal',
          amountPaisa: 30000,
          necessity: 'want',
          tags: ['selfcare'],
          note: 'Shampoo',
        },
      );
    }
  }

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
    categoryReallocations: [],
  };
}

// Built once outside hot Tinybench loops for idempotent timing stability.
const SNAPSHOT_5000 = buildMultiYear5000Snapshot();
const PREBUILT_INDEX = buildHistorySearchIndex(SNAPSHOT_5000);
const COMBINED_FILTERS = {
  ...createDefaultHistoryFilters(),
  dateRange: 'all' as const,
  query: 'মানিব্যাগ',
  necessity: 'want' as const,
  tags: ['cox-bazar'],
};

const crudDb = createFinPulseDb('finpulse-bench-5000');

beforeAll(async () => {
  await crudDb.wallets.bulkPut(SNAPSHOT_5000.wallets);
  await crudDb.categories.bulkPut(SNAPSHOT_5000.categories);
  await crudDb.transactions.bulkPut(SNAPSHOT_5000.transactions);
});

test('5,000-tx multi-year index build stays under 50ms mean latency', async ({ bench }) => {
  const result = await bench('buildHistorySearchIndex (5,000 tx)', () => {
    const idx = buildHistorySearchIndex(SNAPSHOT_5000);
    if (idx.items.length !== 5000) {
      throw new Error('Unexpected index size');
    }
  }).run({ iterations: 20, time: 500 });

  console.info(
    `[Perf 5000] buildHistorySearchIndex mean=${result.latency.mean.toFixed(2)}ms p75=${result.latency.p75.toFixed(2)}ms p99=${result.latency.p99.toFixed(2)}ms`,
  );
  expect(result.latency.mean).toBeLessThan(50);
});

test('5,000-tx combined Bengali search + filter + group stays under 50ms mean latency', async ({
  bench,
}) => {
  const result = await bench('filterAndGroupTransactions (5,000 tx)', () => {
    const grouped = filterAndGroupTransactions(
      PREBUILT_INDEX,
      COMBINED_FILTERS,
      '2026-12',
      '2026-12-30',
    );
    if (grouped.summary.receiptCount === 0) {
      throw new Error('Expected matches');
    }
  }).run({ iterations: 50, time: 500 });

  console.info(
    `[Perf 5000] filterAndGroupTransactions mean=${result.latency.mean.toFixed(2)}ms p75=${result.latency.p75.toFixed(2)}ms p99=${result.latency.p99.toFixed(2)}ms`,
  );
  expect(result.latency.mean).toBeLessThan(50);
});

test('5,000-tx 36-month accounting calculation stays under 50ms mean latency', async ({
  bench,
}) => {
  const result = await bench('computeFullAccountingState (5,000 tx / 36 months)', () => {
    const state = computeFullAccountingState(SNAPSHOT_5000, '2026-12', {
      todayLocalDate: '2026-12-30',
    });
    if (state.cashflow.conservation.reconciliationDriftPaisa !== 0) {
      throw new Error('Unexpected conservation drift');
    }
  }).run({ iterations: 20, time: 500 });

  console.info(
    `[Perf 5000] computeFullAccountingState mean=${result.latency.mean.toFixed(2)}ms p75=${result.latency.p75.toFixed(2)}ms p99=${result.latency.p99.toFixed(2)}ms`,
  );
  expect(result.latency.mean).toBeLessThan(50);
});

test('Dexie local CRUD cycle on 5,000-tx store stays under 50ms mean latency (fixed ID)', async ({
  bench,
}) => {
  const fixedId = 'bench-crud-tx';
  const result = await bench('Dexie put/update/soft-delete cycle (fixed ID)', async () => {
    await crudDb.transactions.put({
      ...BASE,
      id: fixedId,
      kind: 'expense',
      date: '2026-12-30',
      occurredAt: '2026-12-30T10:00:00.000Z',
      totalAmountPaisa: 3000,
      walletId: 'w-cash',
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: 'c-transport',
      isSplit: false,
      necessity: 'essential',
      tags: ['rickshaw'],
      note: 'Bench ride',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    });
    await crudDb.transactions.update(fixedId, {
      totalAmountPaisa: 4000,
      note: 'Bench ride updated',
    });
    const loaded = await crudDb.transactions.get(fixedId);
    if (loaded?.totalAmountPaisa !== 4000) {
      throw new Error('CRUD read mismatch');
    }
    await crudDb.transactions.update(fixedId, {
      deletedAt: '2026-12-30T10:01:00.000Z',
    });
  }).run({ iterations: 30, time: 500 });

  console.info(
    `[Perf 5000] Dexie CRUD cycle mean=${result.latency.mean.toFixed(2)}ms p75=${result.latency.p75.toFixed(2)}ms p99=${result.latency.p99.toFixed(2)}ms`,
  );
  expect(result.latency.mean).toBeLessThan(50);
});

import { describe, expect, it } from 'vitest';
import {
  buildHistorySearchIndex,
  createDefaultHistoryFilters,
  filterAndGroupTransactions,
} from '../../src/client/features/history/history-filter.ts';
import type { AccountingSnapshot } from '../../src/shared/accounting/types.ts';
import type {
  Category,
  Contact,
  DebtEntry,
  Transaction,
  TransactionSplit,
  TuitionStudent,
  Wallet,
} from '../../src/shared/schema.ts';

const BASE = {
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  deletedAt: null,
  deviceId: 'bench-dev',
  syncSeq: 0,
};

function buildSynthetic2000Snapshot(): AccountingSnapshot {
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
      openingEffectiveDate: '2026-01-01',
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
      openingEffectiveDate: '2026-01-01',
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
      openingEffectiveDate: '2026-01-01',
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
      icon: 'circle',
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
      monthlyCapPaisa: null,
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
      monthlyCapPaisa: null,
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
      monthlyCapPaisa: null,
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
  const debtEntries: DebtEntry[] = [];
  const transactions: Transaction[] = [];
  const transactionSplits: TransactionSplit[] = [];

  for (let i = 0; i < 2000; i += 1) {
    const month = String((i % 12) + 1).padStart(2, '0');
    const day = String((i % 28) + 1).padStart(2, '0');
    const date = `2026-${month}-${day}`;
    const occurredAt = `${date}T${String(i % 24).padStart(2, '0')}:15:00.000Z`;
    const isSplit = i % 10 === 0;
    const isIncome = !isSplit && i % 15 === 0;
    const id = `tx-${String(i).padStart(4, '0')}`;

    transactions.push({
      ...BASE,
      id,
      kind: isIncome ? 'income' : 'expense',
      date,
      occurredAt,
      totalAmountPaisa: isSplit ? 80000 : ((i % 20) + 1) * 1500,
      walletId: i % 3 === 0 ? 'w-bkash' : 'w-cash',
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: isSplit
        ? null
        : isIncome
          ? 'c-tuition'
          : i % 2 === 0
            ? 'c-transport'
            : 'c-food',
      isSplit,
      necessity: i % 4 === 0 ? 'want' : 'essential',
      tags: i % 5 === 0 ? ['cox-bazar', 'trip'] : ['daily'],
      note: isSplit ? `Supermarket receipt ${String(i)}` : `Varsity ride ${String(i)}`,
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
    recurringRules: [],
    recurringOccurrences: [],
    tuitionStudents,
    contacts,
    debtEntries,
    monthlyGoals: [],
    savingsGoals: [],
    categoryReallocations: [],
  };
}

describe('history-perf (2,000-transaction benchmark)', () => {
  it('indexes, searches, filters, groups, and summarizes 2,000 transactions in < 50ms', () => {
    const snapshot = buildSynthetic2000Snapshot();

    const tIndexStart = performance.now();
    const index = buildHistorySearchIndex(snapshot);
    const indexMs = performance.now() - tIndexStart;

    const filters = {
      ...createDefaultHistoryFilters(),
      dateRange: 'all' as const,
      query: 'মানিব্যাগ',
      necessity: 'want' as const,
      tags: ['cox-bazar'],
    };

    // Warm-up pass
    filterAndGroupTransactions(index, filters, '2026-12', '2026-12-30');

    const runs = 5;
    let maxFilterMs = 0;
    let matchedCount = 0;
    for (let r = 0; r < runs; r += 1) {
      const start = performance.now();
      const result = filterAndGroupTransactions(index, filters, '2026-12', '2026-12-30');
      const elapsed = performance.now() - start;
      maxFilterMs = Math.max(maxFilterMs, elapsed);
      matchedCount = result.summary.receiptCount;
    }

    console.info(
      `[Phase 6 Perf] 2,000 tx — index build: ${indexMs.toFixed(2)}ms | max filter+search+group+summary: ${maxFilterMs.toFixed(2)}ms | matched: ${String(matchedCount)}`,
    );

    expect(index.items).toHaveLength(2000);
    expect(matchedCount).toBeGreaterThan(0);
    expect(indexMs).toBeLessThan(50);
    expect(maxFilterMs).toBeLessThan(50);
  });
});

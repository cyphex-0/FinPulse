import { describe, expect, it } from 'vitest';
import {
  buildHistorySearchIndex,
  createDefaultHistoryFilters,
  filterAndGroupTransactions,
  parseHistoryFiltersFromSearch,
  resolveDateRangeBounds,
  serializeHistoryFiltersToSearch,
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

const ISO = '2026-12-30T06:00:00.000Z';
const BASE = {
  createdAt: ISO,
  updatedAt: ISO,
  deletedAt: null,
  deviceId: 'dev-1',
  syncSeq: 0,
};

function makeSnapshot(): AccountingSnapshot {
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
      openingBalancePaisa: 50000,
      openingEffectiveDate: '2026-11-01',
      isArchived: false,
    },
    {
      ...BASE,
      id: 'w-savings',
      name: 'Savings Wallet',
      icon: 'piggy-bank',
      color: '#059669',
      sortOrder: 1,
      isOnBudget: false,
      containerType: 'savings',
      isDefault: false,
      openingBalancePaisa: 4700000,
      openingEffectiveDate: '2026-11-01',
      isArchived: false,
    },
  ];
  const categories: Category[] = [
    {
      ...BASE,
      id: 'c-general',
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
      id: 'c-food',
      name: 'Food',
      parentId: 'c-general',
      role: 'expense',
      icon: 'utensils',
      color: '#f97316',
      sortOrder: 0,
      monthlyCapPaisa: null,
      pinToHome: true,
      isArchived: false,
    },
    {
      ...BASE,
      id: 'c-personal',
      name: 'Personal Care',
      parentId: 'c-general',
      role: 'expense',
      icon: 'sparkles',
      color: '#ec4899',
      sortOrder: 1,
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
  const students: TuitionStudent[] = [
    {
      ...BASE,
      id: 'st-1',
      name: 'Amina Rahman',
      monthlyFeePaisa: 500000,
      expectedSalaryDay: 5,
      defaultWalletId: 'w-cash',
      isArchived: false,
      archivedFromMonth: null,
      note: null,
    },
  ];
  const contacts: Contact[] = [
    {
      ...BASE,
      id: 'ct-1',
      name: 'Rahim Uddin',
      direction: 'receivable',
      dueDate: null,
      note: null,
      isArchived: false,
    },
  ];
  const debtEntries: DebtEntry[] = [
    {
      ...BASE,
      id: 'de-1',
      contactId: 'ct-1',
      eventType: 'repayment',
      amountPaisa: 300000,
      date: '2026-12-20',
      walletId: 'w-savings',
      linkedTransactionId: 'tx-debt',
      countsTowardMonthlySavings: null,
      note: 'Partial repayment',
    },
  ];
  const transactions: Transaction[] = [
    {
      ...BASE,
      id: 'tx-split',
      kind: 'expense',
      date: '2026-12-30',
      occurredAt: '2026-12-30T10:00:00.000Z',
      totalAmountPaisa: 80000, // ৳800 receipt
      walletId: 'w-cash',
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: null,
      isSplit: true,
      necessity: 'essential',
      tags: ['shopping'],
      note: 'Supermarket trip',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    },
    {
      ...BASE,
      id: 'tx-tuition',
      kind: 'income',
      date: '2026-12-30',
      occurredAt: '2026-12-30T08:00:00.000Z',
      totalAmountPaisa: 500000,
      walletId: 'w-cash',
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: 'c-tuition',
      isSplit: false,
      necessity: 'essential',
      tags: ['monthly'],
      note: 'Dec tuition fee',
      tuitionStudentId: 'st-1',
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    },
    {
      ...BASE,
      id: 'tx-transfer',
      kind: 'transfer',
      date: '2026-12-29',
      occurredAt: '2026-12-29T09:00:00.000Z',
      totalAmountPaisa: 300000,
      walletId: 'w-cash',
      targetWalletId: 'w-savings',
      linkedParentTransactionId: null,
      subCategoryId: null,
      isSplit: false,
      necessity: 'essential',
      tags: [],
      note: 'Monthly savings move',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    },
    {
      ...BASE,
      id: 'tx-debt',
      kind: 'debt_movement',
      date: '2026-12-20',
      occurredAt: '2026-12-20T09:00:00.000Z',
      totalAmountPaisa: 300000,
      walletId: 'w-savings',
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: null,
      isSplit: false,
      necessity: 'essential',
      tags: [],
      note: 'Rahim repaid',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: 'de-1',
    },
    {
      ...BASE,
      id: 'tx-adj',
      kind: 'balance_adjustment',
      date: '2026-12-18',
      occurredAt: '2026-12-18T09:00:00.000Z',
      totalAmountPaisa: -2500,
      walletId: 'w-cash',
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: null,
      isSplit: false,
      necessity: 'essential',
      tags: [],
      note: 'Cash recount',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    },
    {
      ...BASE,
      id: 'tx-nov',
      kind: 'expense',
      date: '2026-11-25',
      occurredAt: '2026-11-25T10:00:00.000Z',
      totalAmountPaisa: 12000, // ৳120 in Nov
      walletId: 'w-cash',
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: 'c-food',
      isSplit: false,
      necessity: 'want',
      tags: ['cox-bazar'],
      note: 'Beach snacks',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    },
  ];
  const transactionSplits: TransactionSplit[] = [
    {
      ...BASE,
      id: 'sp-1',
      transactionId: 'tx-split',
      subCategoryId: 'c-food',
      amountPaisa: 50000,
      necessity: 'essential',
      tags: ['kitchen'],
      note: 'Vegetables',
    },
    {
      ...BASE,
      id: 'sp-2',
      transactionId: 'tx-split',
      subCategoryId: 'c-personal',
      amountPaisa: 30000,
      necessity: 'want',
      tags: ['selfcare'],
      note: 'Shampoo',
    },
  ];

  return {
    wallets,
    categories,
    transactions,
    transactionSplits,
    recurringRules: [],
    recurringOccurrences: [],
    tuitionStudents: students,
    contacts,
    debtEntries,
    monthlyGoals: [],
    savingsGoals: [],
    categoryReallocations: [],
  };
}

describe('history-filter', () => {
  it('defaults date range to active month and keeps cashflow summary pure (excluding transfer/debt/adjustment)', () => {
    const index = buildHistorySearchIndex(makeSnapshot());
    const defaults = createDefaultHistoryFilters();
    expect(defaults.dateRange).toBe('month');

    const res = filterAndGroupTransactions(index, defaults, '2026-12', '2026-12-30');
    expect(res.summary.receiptCount).toBe(5); // Nov excluded
    expect(res.summary.totalOutflowPaisa).toBe(80000); // split counted ONCE as ৳800
    expect(res.summary.totalInflowPaisa).toBe(500000); // ৳5,000 tuition
    expect(res.summary.outflowCount).toBe(1);
    expect(res.summary.averagePaisa).toBe(80000);
    expect(res.summary.transferTotalPaisa).toBe(300000);
    expect(res.summary.otherTotalPaisa).toBe(302500); // ৳3,000 debt + |−৳25| adj

    // Daily header for Dec 30
    expect(res.groups[0]?.date).toBe('2026-12-30');
    expect(res.groups[0]?.spentPaisa).toBe(80000);
    expect(res.groups[0]?.incomePaisa).toBe(500000);
  });

  it('searches across Bengali wallet names, #tags, contact/student names, split notes, and numeric amounts', () => {
    const index = buildHistorySearchIndex(makeSnapshot());
    const allFilters = { ...createDefaultHistoryFilters(), dateRange: 'all' as const };

    expect(
      filterAndGroupTransactions(
        index,
        { ...allFilters, query: 'মানিব্যাগ' },
        '2026-12',
        '2026-12-30',
      ).summary.receiptCount,
    ).toBe(5); // cash used in 5 of 6 rows (debt was savings only)

    expect(
      filterAndGroupTransactions(
        index,
        { ...allFilters, query: '#cox-bazar' },
        '2026-12',
        '2026-12-30',
      ).groups[0]?.items[0]?.transaction.id,
    ).toBe('tx-nov');

    expect(
      filterAndGroupTransactions(index, { ...allFilters, query: 'Amina' }, '2026-12', '2026-12-30')
        .groups[0]?.items[0]?.transaction.id,
    ).toBe('tx-tuition');

    expect(
      filterAndGroupTransactions(index, { ...allFilters, query: 'Rahim' }, '2026-12', '2026-12-30')
        .groups[0]?.items[0]?.transaction.id,
    ).toBe('tx-debt');

    expect(
      filterAndGroupTransactions(
        index,
        { ...allFilters, query: 'shampoo' },
        '2026-12',
        '2026-12-30',
      ).groups[0]?.items[0]?.transaction.id,
    ).toBe('tx-split');

    expect(
      filterAndGroupTransactions(index, { ...allFilters, query: '৳500' }, '2026-12', '2026-12-30')
        .groups[0]?.items[0]?.transaction.id,
    ).toBe('tx-split'); // split line amount matches ৳500
  });

  it('applies split-aware Parent/Sub-Category, Necessity, and #tags filters without dropping split receipts', () => {
    const index = buildHistorySearchIndex(makeSnapshot());
    const allFilters = { ...createDefaultHistoryFilters(), dateRange: 'all' as const };

    // Filter by sub-category Personal Care (only inside split line sp-2!)
    const bySub = filterAndGroupTransactions(
      index,
      { ...allFilters, categoryId: 'c-personal' },
      '2026-12',
      '2026-12-30',
    );
    expect(bySub.groups[0]?.items.map((i) => i.transaction.id)).toEqual(['tx-split']);

    // Filter by Parent Category General (matches split receipt + Nov food)
    const byParent = filterAndGroupTransactions(
      index,
      { ...allFilters, categoryId: 'c-general' },
      '2026-12',
      '2026-12-30',
    );
    expect(byParent.summary.receiptCount).toBe(2);

    // Filter by Necessity = Want (header is essential, child line sp-2 is want!)
    const byWant = filterAndGroupTransactions(
      index,
      { ...allFilters, necessity: 'want' },
      '2026-12',
      '2026-12-30',
    );
    expect(byWant.summary.receiptCount).toBe(2); // tx-split + tx-nov

    // Filter by split child tag #selfcare AND parent header tag #shopping
    const byTags = filterAndGroupTransactions(
      index,
      { ...allFilters, tags: ['shopping', 'selfcare'] },
      '2026-12',
      '2026-12-30',
    );
    expect(byTags.groups[0]?.items.map((i) => i.transaction.id)).toEqual(['tx-split']);
  });

  it('combines budget scope, wallet, kind, and min-max amount filters accurately', () => {
    const index = buildHistorySearchIndex(makeSnapshot());
    const offBudget = filterAndGroupTransactions(
      index,
      {
        ...createDefaultHistoryFilters(),
        dateRange: 'all',
        walletBudgetScope: 'off_budget',
      },
      '2026-12',
      '2026-12-30',
    );
    // Matches transfer (target=savings) and debt (wallet=savings)
    expect(offBudget.summary.receiptCount).toBe(2);

    const amountBounded = filterAndGroupTransactions(
      index,
      {
        ...createDefaultHistoryFilters(),
        dateRange: 'all',
        kinds: ['expense'],
        minAmountPaisa: 50000,
        maxAmountPaisa: 100000,
      },
      '2026-12',
      '2026-12-30',
    );
    expect(amountBounded.summary.receiptCount).toBe(1);
    expect(amountBounded.groups[0]?.items[0]?.transaction.id).toBe('tx-split');
  });

  it('resolves all date range presets and round-trips URL query params while preserving month', () => {
    expect(resolveDateRangeBounds('today', '2026-12', '2026-12-30', null, null)).toEqual({
      start: '2026-12-30',
      end: '2026-12-30',
    });
    expect(resolveDateRangeBounds('week', '2026-12', '2026-12-30', null, null)).toEqual({
      start: '2026-12-28', // Mon Dec 28
      end: '2027-01-03', // Sun Jan 3
    });
    expect(resolveDateRangeBounds('last_month', '2026-12', '2026-12-30', null, null)).toEqual({
      start: '2026-11-01',
      end: '2026-11-30',
    });

    const filters = {
      ...createDefaultHistoryFilters(),
      query: 'মানিব্যাগ',
      dateRange: 'custom' as const,
      customStart: '2026-12-01',
      customEnd: '2026-12-30',
      kinds: ['expense', 'income'] as const,
      categoryId: 'c-food',
      walletBudgetScope: 'on_budget' as const,
      walletId: 'w-cash',
      necessity: 'want' as const,
      tags: ['eid-2026', 'campus'],
      minAmountPaisa: 5000,
      maxAmountPaisa: 90000,
    };
    const qs = serializeHistoryFiltersToSearch(
      { ...filters, kinds: [...filters.kinds] },
      '?month=2026-12',
    );
    expect(qs).toContain('month=2026-12');
    const parsed = parseHistoryFiltersFromSearch(qs);
    expect(parsed).toEqual({ ...filters, kinds: [...filters.kinds] });
  });
});

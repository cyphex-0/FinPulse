import { describe, expect, it } from 'vitest';
import {
  buildTransactionsCsv,
  formatCsvNumericAmount,
  neutralizeCsvTextCell,
} from '../../src/client/features/history/csv-export.ts';
import {
  buildHistorySearchIndex,
  createDefaultHistoryFilters,
  filterAndGroupTransactions,
} from '../../src/client/features/history/history-filter.ts';
import type { AccountingSnapshot } from '../../src/shared/accounting/types.ts';
import type { Category, Transaction, TransactionSplit, Wallet } from '../../src/shared/schema.ts';

const ISO = '2026-12-30T06:00:00.000Z';
const BASE = {
  createdAt: ISO,
  updatedAt: ISO,
  deletedAt: null,
  deviceId: 'dev-1',
  syncSeq: 0,
};

describe('csv-export', () => {
  it('neutralizes formula triggers on text cells (incl. leading whitespace) while preserving Bengali UTF-8', () => {
    expect(neutralizeCsvTextCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(neutralizeCsvTextCell('+cmd|/c calc')).toBe("'+cmd|/c calc");
    expect(neutralizeCsvTextCell('-1+1')).toBe("'-1+1");
    expect(neutralizeCsvTextCell('@SUM(1)')).toBe("'@SUM(1)");
    expect(neutralizeCsvTextCell('\t=1+1')).toBe('"\'\t=1+1"');
    expect(neutralizeCsvTextCell('\r=1+1')).toBe('"\'\r=1+1"');
    expect(neutralizeCsvTextCell('  =SUM(1)')).toBe("'  =SUM(1)");
    expect(neutralizeCsvTextCell('মানিব্যাগ (Cash)')).toBe('মানিব্যাগ (Cash)');
    expect(neutralizeCsvTextCell('Tea, "Hot"\nCafe')).toBe('"Tea, ""Hot""\nCafe"');
    expect(neutralizeCsvTextCell('Bus - campus')).toBe('Bus - campus');
  });

  it('formats signed integer paisa as exact uncorrupted numeric CSV values', () => {
    expect(formatCsvNumericAmount(-7000)).toBe('-70');
    expect(formatCsvNumericAmount(-1850)).toBe('-18.50');
    expect(formatCsvNumericAmount(500000)).toBe('5000');
    expect(formatCsvNumericAmount(5)).toBe('0.05');
    expect(formatCsvNumericAmount(0)).toBe('0');
  });

  it('prepends UTF-8 BOM, keeps Bengali intact, neutralizes formula text, and leaves negative numbers unprefixed', () => {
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
        openingEffectiveDate: '2026-12-01',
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
        id: 'c-food',
        name: 'Food',
        parentId: 'c-gen',
        role: 'expense',
        icon: 'utensils',
        color: '#f97316',
        sortOrder: 0,
        monthlyCapPaisa: null,
        pinToHome: true,
        isArchived: false,
      },
    ];
    const transactions: Transaction[] = [
      {
        ...BASE,
        id: 'tx-1',
        kind: 'expense',
        date: '2026-12-30',
        occurredAt: '2026-12-30T10:00:00.000Z',
        totalAmountPaisa: 1850,
        walletId: 'w-cash',
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: 'c-food',
        isSplit: false,
        necessity: 'essential',
        tags: ['lunch'],
        note: '=SUM(A1)',
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
      {
        ...BASE,
        id: 'tx-2',
        kind: 'expense',
        date: '2026-12-30',
        occurredAt: '2026-12-30T09:00:00.000Z',
        totalAmountPaisa: 7000,
        walletId: 'w-cash',
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: null,
        isSplit: true,
        necessity: 'essential',
        tags: ['groceries'],
        note: 'Supermarket',
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
    ];
    const splits: TransactionSplit[] = [
      {
        ...BASE,
        id: 'sp-1',
        transactionId: 'tx-2',
        subCategoryId: 'c-food',
        amountPaisa: 5000,
        necessity: 'essential',
        tags: [],
        note: 'Rice',
      },
      {
        ...BASE,
        id: 'sp-2',
        transactionId: 'tx-2',
        subCategoryId: 'c-food',
        amountPaisa: 2000,
        necessity: 'want',
        tags: [],
        note: 'Snack',
      },
    ];
    const snap: AccountingSnapshot = {
      wallets,
      categories,
      transactions,
      transactionSplits: splits,
      recurringRules: [],
      recurringOccurrences: [],
      tuitionStudents: [],
      contacts: [],
      debtEntries: [],
      monthlyGoals: [],
      savingsGoals: [],
      categoryReallocations: [],
    };
    const index = buildHistorySearchIndex(snap);
    const filtered = filterAndGroupTransactions(
      index,
      createDefaultHistoryFilters(),
      '2026-12',
      '2026-12-30',
    );
    const csv = buildTransactionsCsv(filtered.groups, index, { timeZone: 'Asia/Dhaka' });

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('মানিব্যাগ');
    expect(csv).toContain("'=SUM(A1)");
    expect(csv).toContain(',-18.50,18.50,');
    expect(csv).toContain(',-70,70,');
    expect(csv).not.toContain("'-18.50");
    expect(csv).not.toContain("'-70");
    expect(csv).toContain('Food: 50 (Essential); Food: 20 (Want)');
    expect(csv).toContain('\r\n');
  });
});

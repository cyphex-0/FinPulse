import { describe, expect, it } from 'vitest';
import {
  appPreferencesSchema,
  categoryReallocationSchema,
  categorySchema,
  debtEntrySchema,
  normalizeTags,
  syncedSnapshotV1Schema,
  transactionSchema,
  validateCategoryDepth,
  validateSplitGroup,
  walletSchema,
  type Category,
  type Transaction,
  type TransactionSplit,
} from '../../src/shared/schema.ts';
import {
  createDefaultPreferences,
  createStarterCategories,
  createStarterWallets,
  ensureGeneralSubCategory,
} from '../../src/shared/seeds.ts';

const baseEnvelope = {
  id: '01950000-0000-7000-8000-000000000001',
  createdAt: '2026-12-29T16:00:00.000Z',
  updatedAt: '2026-12-29T16:00:00.000Z',
  deletedAt: null,
  deviceId: 'device-a',
  syncSeq: 0,
};

function makeSeedCtx() {
  let n = 0;
  return {
    deviceId: 'device-seed',
    nowIso: '2026-12-29T16:00:00.000Z',
    idFactory: () => {
      n += 1;
      return `seed-id-${String(n).padStart(3, '0')}`;
    },
  };
}

describe('Zod v4 shared schemas & invariants', () => {
  it('enforces exact integer paisa and rejects floats across entity schemas', () => {
    const validWallet = walletSchema.parse({
      ...baseEnvelope,
      name: 'মানিব্যাগ',
      icon: 'wallet',
      color: '#10b981',
      sortOrder: 0,
      isOnBudget: true,
      containerType: 'spending',
      isDefault: true,
      openingBalancePaisa: 30000,
      openingEffectiveDate: '2026-12-01',
      isArchived: false,
    });
    expect(validWallet.name).toBe('মানিব্যাগ');
    expect(validWallet.openingBalancePaisa).toBe(30000);

    expect(() =>
      walletSchema.parse({
        ...validWallet,
        openingBalancePaisa: 300.5,
      }),
    ).toThrow();
  });

  it('validates transaction kinds including debt_movement, transfer, balance_adjustment, and splits', () => {
    const expense = transactionSchema.parse({
      ...baseEnvelope,
      kind: 'expense',
      date: '2026-12-29',
      occurredAt: '2026-12-29T16:00:00.000Z',
      totalAmountPaisa: 3000,
      walletId: 'w-cash',
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: 'cat-transport',
      isSplit: false,
      necessity: 'essential',
      tags: ['#Rickshaw', 'daily', 'rickshaw'],
      note: 'Varsity ride',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    });
    expect(expense.tags).toEqual(['rickshaw', 'daily']);

    // Transfer requires distinct targetWalletId and null subCategoryId
    expect(() =>
      transactionSchema.parse({
        ...expense,
        kind: 'transfer',
        targetWalletId: 'w-cash',
        subCategoryId: null,
      }),
    ).toThrow();
    expect(
      transactionSchema.parse({
        ...expense,
        kind: 'transfer',
        targetWalletId: 'w-savings',
        subCategoryId: null,
      }).kind,
    ).toBe('transfer');

    // Balance adjustment allows negative signed non-zero delta, rejects 0
    expect(
      transactionSchema.parse({
        ...expense,
        kind: 'balance_adjustment',
        totalAmountPaisa: -1500,
        subCategoryId: null,
      }).totalAmountPaisa,
    ).toBe(-1500);
    expect(() =>
      transactionSchema.parse({
        ...expense,
        kind: 'balance_adjustment',
        totalAmountPaisa: 0,
        subCategoryId: null,
      }),
    ).toThrow();

    // Locked debt_movement contract: signed non-zero, subCategoryId null, sourceDebtEntryId required
    const debtTx = transactionSchema.parse({
      ...expense,
      kind: 'debt_movement',
      totalAmountPaisa: -300000,
      subCategoryId: null,
      sourceDebtEntryId: 'debt-1',
    });
    expect(debtTx.kind).toBe('debt_movement');
    expect(debtTx.sourceDebtEntryId).toBe('debt-1');
    expect(() =>
      transactionSchema.parse({
        ...debtTx,
        sourceDebtEntryId: null,
      }),
    ).toThrow();
    expect(() =>
      transactionSchema.parse({
        ...debtTx,
        subCategoryId: 'cat-food',
      }),
    ).toThrow();
    expect(() =>
      transactionSchema.parse({
        ...debtTx,
        totalAmountPaisa: 0,
      }),
    ).toThrow();

    // Recurring metadata must be paired
    expect(() =>
      transactionSchema.parse({
        ...expense,
        recurringRuleId: 'rule-1',
        recurringCycleKey: null,
      }),
    ).toThrow();
  });

  it('validates debt entry wallet coupling and category reallocations', () => {
    expect(
      debtEntrySchema.parse({
        ...baseEnvelope,
        contactId: 'c-1',
        eventType: 'old_existing_due',
        amountPaisa: 500000,
        date: '2026-12-01',
        walletId: null,
        linkedTransactionId: null,
        countsTowardMonthlySavings: null,
        note: 'Pre-app loan',
      }).eventType,
    ).toBe('old_existing_due');

    expect(() =>
      debtEntrySchema.parse({
        ...baseEnvelope,
        contactId: 'c-1',
        eventType: 'old_existing_due',
        amountPaisa: 500000,
        date: '2026-12-01',
        walletId: 'w-cash',
        linkedTransactionId: null,
        countsTowardMonthlySavings: null,
        note: null,
      }),
    ).toThrow();

    expect(() =>
      debtEntrySchema.parse({
        ...baseEnvelope,
        contactId: 'c-1',
        eventType: 'repayment',
        amountPaisa: 300000,
        date: '2026-12-15',
        walletId: null,
        linkedTransactionId: null,
        countsTowardMonthlySavings: false,
        note: null,
      }),
    ).toThrow();

    expect(() =>
      categoryReallocationSchema.parse({
        ...baseEnvelope,
        monthKey: '2026-12',
        fromSubCategoryId: 'cat-food',
        toSubCategoryId: 'cat-food',
        amountPaisa: 50000,
        note: null,
      }),
    ).toThrow();
  });

  it('validates split receipt invariant (>= 2 lines & exact sum) and 2-level category depth', () => {
    const splitHeader: Transaction = {
      ...baseEnvelope,
      kind: 'expense',
      date: '2026-12-29',
      occurredAt: '2026-12-29T16:00:00.000Z',
      totalAmountPaisa: 80000,
      walletId: 'w-cash',
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: null,
      isSplit: true,
      necessity: 'essential',
      tags: [],
      note: 'Supermarket',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    };
    const splits: TransactionSplit[] = [
      {
        ...baseEnvelope,
        id: 'sp-1',
        transactionId: splitHeader.id,
        subCategoryId: 'cat-food',
        amountPaisa: 50000,
        necessity: 'essential',
        tags: [],
        note: null,
      },
      {
        ...baseEnvelope,
        id: 'sp-2',
        transactionId: splitHeader.id,
        subCategoryId: 'cat-personal',
        amountPaisa: 30000,
        necessity: 'want',
        tags: ['care'],
        note: null,
      },
    ];

    const [firstSplit, secondSplit] = splits;
    if (!firstSplit || !secondSplit) {
      throw new Error('Expected two split lines in test fixture.');
    }
    expect(validateSplitGroup(splitHeader, splits).ok).toBe(true);
    expect(validateSplitGroup(splitHeader, [firstSplit]).ok).toBe(false);
    expect(
      validateSplitGroup(splitHeader, [firstSplit, { ...secondSplit, amountPaisa: 29999 }]).ok,
    ).toBe(false);

    const parent: Category = categorySchema.parse({
      ...baseEnvelope,
      id: 'parent-1',
      name: 'General',
      parentId: null,
      role: 'expense',
      icon: 'folder',
      color: '#64748b',
      sortOrder: 0,
      monthlyCapPaisa: null,
      pinToHome: false,
      isArchived: false,
    });
    const child: Category = { ...parent, id: 'child-1', name: 'Food', parentId: 'parent-1' };
    const map = new Map<string, Category>([
      [parent.id, parent],
      [child.id, child],
    ]);

    expect(validateCategoryDepth(null, map).ok).toBe(true);
    expect(validateCategoryDepth('parent-1', map).ok).toBe(true);
    expect(validateCategoryDepth('child-1', map).ok).toBe(false);
    expect(validateCategoryDepth('missing-id', map).ok).toBe(false);

    expect(normalizeTags(['  #Cox-Bazar ', 'EID-2026', 'cox-bazar', '#', ''])).toEqual([
      'cox-bazar',
      'eid-2026',
    ]);
  });

  it('builds pure starter defaults matching confirmed decisions and parses syncedSnapshotV1Schema', () => {
    const ctx = makeSeedCtx();
    const prefs = createDefaultPreferences(ctx);
    expect(appPreferencesSchema.parse(prefs)).toEqual({
      id: 'default',
      createdAt: '2026-12-29T16:00:00.000Z',
      updatedAt: '2026-12-29T16:00:00.000Z',
      deletedAt: null,
      deviceId: 'device-seed',
      syncSeq: 0,
      currencySymbol: '৳',
      groupingMode: 'western',
      hideWholeDecimals: true,
      timezone: 'Asia/Dhaka',
      presetAmountsPaisa: [2000, 3000, 5000, 10000],
      microLeakageThresholdPaisa: 5000,
      microLeakageMode: 'want_only',
      showAllTimeSavingsOnHome: false,
      includeDirectRepaymentsInMonthlySavings: false,
      dailyCheckInEnabled: true,
      dailyCheckInTime: '22:00',
      upcomingBillReminderDays: 3,
      tuitionReminderEnabled: true,
      weeklyBackupReminderEnabled: true,
      theme: 'system',
      dismissedReviewMonths: [],
    });

    const categories = createStarterCategories(ctx);
    const parents = categories.filter((c) => c.parentId === null);
    expect(parents.length).toBeGreaterThanOrEqual(4);
    for (const parent of parents) {
      const hasGeneral = categories.some((c) => c.parentId === parent.id && c.name === 'General');
      expect(hasGeneral).toBe(true);
    }
    expect(categories.some((c) => c.name === 'Transport' && c.pinToHome)).toBe(true);
    expect(categories.some((c) => c.name === 'Fees/Charges')).toBe(true);

    // ensureGeneralSubCategory creates only when missing
    const customParent = parents[0];
    if (!customParent) {
      throw new Error('Expected starter parent categories.');
    }
    const existingSubs = categories.filter((c) => c.parentId === customParent.id);
    expect(ensureGeneralSubCategory(customParent, existingSubs, ctx)).toBeNull();
    expect(ensureGeneralSubCategory(customParent, [], ctx)?.name).toBe('General');

    const wallets = createStarterWallets(ctx, { openingEffectiveDate: '2026-12-01' });
    expect(wallets.map((w) => w.name)).toContain('মানিব্যাগ');
    expect(wallets.filter((w) => w.isDefault)).toHaveLength(1);
    expect(wallets.some((w) => !w.isOnBudget && w.containerType === 'savings')).toBe(true);

    const snapshot = syncedSnapshotV1Schema.parse({
      schemaVersion: 1,
      appPreferences: [prefs],
      categories,
      wallets,
      contacts: [],
      tuitionStudents: [],
      savingsGoals: [],
      monthlyGoals: [],
      recurringRules: [],
      transactions: [],
      transactionSplits: [],
      quickTemplates: [],
      recurringOccurrences: [],
      debtEntries: [],
      categoryReallocations: [],
    });
    expect(snapshot.schemaVersion).toBe(1);
    expect(snapshot.wallets).toHaveLength(3);
  });
});

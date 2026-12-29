import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db/index.ts';
import {
  archiveOrDeleteCategory,
  createCategoryReallocation,
  createParentCategory,
  createSubCategory,
  getSelectableSubCategories,
  listCategoryTree,
  reorderCategories,
  unarchiveCategory,
  updateCategory,
} from '../../src/client/features/categories/category-service.ts';
import { createSyncOutbox } from '../../src/client/sync/outbox.ts';
import { computeCategoryCaps, computeWalletBalances } from '../../src/shared/accounting/index.ts';
import { GENERAL_SUBCATEGORY_NAME } from '../../src/shared/constants.ts';
import type { AccountingSnapshot } from '../../src/shared/accounting/types.ts';

const openDbs: FinPulseDatabase[] = [];
const FIXED_NOW = '2026-12-15T06:00:00.000Z';

function makeHarness(name: string) {
  let idCounter = 0;
  const db = createFinPulseDb(name, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  openDbs.push(db);
  const outbox = createSyncOutbox(db, {
    getDeviceId: () => Promise.resolve('dev-test-1'),
    now: () => new Date(FIXED_NOW),
    idTokenFactory: () => {
      idCounter += 1;
      return `tok-${String(idCounter)}`;
    },
  });
  return { db, outbox };
}

function emptySnapshot(overrides: Partial<AccountingSnapshot> = {}): AccountingSnapshot {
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

afterEach(async () => {
  await Promise.all(openDbs.splice(0).map((db) => db.delete()));
});

describe('category-service', () => {
  it('auto-creates a "General" sub-category when creating a parent category and dirties outbox', async () => {
    const { db, outbox } = makeHarness('cat-auto-general');
    const created = await createParentCategory(outbox, db, {
      name: 'Lifestyle',
      role: 'expense',
      icon: 'sparkles',
      color: '#ec4899',
    });

    expect(created.parent.parentId).toBeNull();
    expect(created.generalSubCategory.parentId).toBe(created.parent.id);
    expect(created.generalSubCategory.name).toBe(GENERAL_SUBCATEGORY_NAME);
    expect(created.generalSubCategory.role).toBe('expense');

    const tree = listCategoryTree(await db.categories.toArray());
    expect(tree).toHaveLength(1);
    expect(tree[0]?.children.map((c) => c.name)).toEqual(['General']);
    expect(await outbox.countDirtyEntries()).toBe(2);
  });

  it('enforces max depth 2 and inherits parent role on sub-category creation', async () => {
    const { db, outbox } = makeHarness('cat-depth-role');
    const { parent, generalSubCategory } = await createParentCategory(outbox, db, {
      name: 'Income',
      role: 'income',
      icon: 'trending-up',
      color: '#10b981',
    });

    const tuition = await createSubCategory(outbox, db, {
      parentId: parent.id,
      name: 'Tuition',
      icon: 'graduation-cap',
      color: '#059669',
      pinToHome: true,
      monthlyCapPaisa: null,
    });
    expect(tuition.role).toBe('income');
    expect(tuition.pinToHome).toBe(true);

    await expect(
      createSubCategory(outbox, db, {
        parentId: generalSubCategory.id,
        name: 'Too Deep',
        icon: 'circle',
        color: '#64748b',
      }),
    ).rejects.toThrow(/2 levels/i);
  });

  it('cascades parent role change when unreferenced, and blocks it when referenced', async () => {
    const { db, outbox } = makeHarness('cat-role-guard');
    const { parent, generalSubCategory } = await createParentCategory(outbox, db, {
      name: 'Flexible',
      role: 'expense',
      icon: 'wallet',
      color: '#64748b',
    });
    const sub = await createSubCategory(outbox, db, {
      parentId: parent.id,
      name: 'Misc',
      icon: 'circle',
      color: '#64748b',
    });

    // Unreferenced -> role change cascades to both children.
    await updateCategory(outbox, db, parent.id, { role: 'savings_investment' });
    const afterCascade = await db.categories.toArray();
    expect(afterCascade.every((c) => c.role === 'savings_investment')).toBe(true);

    // Reference one child with an active transaction -> role change on parent must be blocked.
    const wallet = await outbox.putSyncedRecord('wallets', {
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
    });
    await outbox.putSyncedRecord('transactions', {
      id: 'tx-1',
      kind: 'expense',
      date: '2026-12-10',
      occurredAt: FIXED_NOW,
      totalAmountPaisa: 10000,
      walletId: wallet.id,
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: sub.id,
      isSplit: false,
      necessity: 'essential',
      tags: [],
      note: 'Referenced',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    });

    await expect(updateCategory(outbox, db, parent.id, { role: 'expense' })).rejects.toThrow(
      /referenced/i,
    );
    expect((await db.categories.get(parent.id))?.role).toBe('savings_investment');
    expect((await db.categories.get(generalSubCategory.id))?.role).toBe('savings_investment');
  });

  it('reorders sibling categories atomically', async () => {
    const { db, outbox } = makeHarness('cat-reorder');
    const a = await createParentCategory(outbox, db, {
      name: 'Alpha',
      role: 'expense',
      icon: 'circle',
      color: '#64748b',
    });
    const b = await createParentCategory(outbox, db, {
      name: 'Beta',
      role: 'expense',
      icon: 'circle',
      color: '#64748b',
    });
    const c = await createParentCategory(outbox, db, {
      name: 'Gamma',
      role: 'expense',
      icon: 'circle',
      color: '#64748b',
    });

    await reorderCategories(outbox, db, [c.parent.id, a.parent.id, b.parent.id]);
    const tree = listCategoryTree(await db.categories.toArray());
    expect(tree.map((p) => p.parent.id)).toEqual([c.parent.id, a.parent.id, b.parent.id]);
    expect(tree.map((p) => p.parent.sortOrder)).toEqual([0, 1, 2]);
  });

  it('safely archives referenced categories, preserves historical labels, supports unarchive, and protects selectable child invariant', async () => {
    const { db, outbox } = makeHarness('cat-archive');
    const { parent, generalSubCategory } = await createParentCategory(outbox, db, {
      name: 'Food & Dining',
      role: 'expense',
      icon: 'utensils',
      color: '#f97316',
    });
    const tea = await createSubCategory(outbox, db, {
      parentId: parent.id,
      name: 'Tea',
      icon: 'circle',
      color: '#f97316',
      monthlyCapPaisa: 50000,
    });
    const wallet = await outbox.putSyncedRecord('wallets', {
      id: 'w-1',
      name: 'মানিব্যাগ',
      icon: 'wallet',
      color: '#10b981',
      sortOrder: 0,
      isOnBudget: true,
      containerType: 'spending',
      isDefault: true,
      openingBalancePaisa: 100000,
      openingEffectiveDate: '2026-12-01',
      isArchived: false,
    });
    const tx = await outbox.putSyncedRecord('transactions', {
      id: 'tx-tea',
      kind: 'expense',
      date: '2026-12-05',
      occurredAt: FIXED_NOW,
      totalAmountPaisa: 5000,
      walletId: wallet.id,
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: tea.id,
      isSplit: false,
      necessity: 'want',
      tags: [],
      note: 'Morning tea',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    });

    const outcome = await archiveOrDeleteCategory(outbox, db, tea.id);
    expect(outcome.action).toBe('archived');

    const catsAfterArchive = await db.categories.toArray();
    const selectable = getSelectableSubCategories(catsAfterArchive, { role: 'expense' });
    expect(selectable.map((c) => c.id)).toEqual([generalSubCategory.id]);

    // Historical editing option includes archived ID.
    const selectableForEdit = getSelectableSubCategories(catsAfterArchive, {
      role: 'expense',
      includeCategoryIds: [tea.id],
    });
    expect(selectableForEdit.some((c) => c.id === tea.id)).toBe(true);

    // Phase 3 historical cap labels remain intact.
    const caps = computeCategoryCaps(
      emptySnapshot({ wallets: [wallet], categories: catsAfterArchive, transactions: [tx] }),
      '2026-12',
    );
    expect(caps.find((c) => c.subCategoryId === tea.id)?.name).toBe('Tea');
    expect(caps.find((c) => c.subCategoryId === tea.id)?.spentPaisa).toBe(5000);

    // Sole remaining active "General" child cannot be archived on an active parent.
    await expect(archiveOrDeleteCategory(outbox, db, generalSubCategory.id)).rejects.toThrow(
      /general|last active/i,
    );

    // Unarchive restores Tea to selectable lists.
    await unarchiveCategory(outbox, db, tea.id);
    const selectableAfterRestore = getSelectableSubCategories(await db.categories.toArray(), {
      role: 'expense',
    });
    expect(selectableAfterRestore.some((c) => c.id === tea.id)).toBe(true);

    // Unreferenced category soft-deletes cleanly.
    const unused = await createSubCategory(outbox, db, {
      parentId: parent.id,
      name: 'Unused',
      icon: 'circle',
      color: '#64748b',
    });
    const unusedOutcome = await archiveOrDeleteCategory(outbox, db, unused.id);
    expect(unusedOutcome.action).toBe('deleted');
    expect((await db.categories.get(unused.id))?.deletedAt).not.toBeNull();
  });

  it('auto-creates a replacement "General" sub-category if the sole non-General child is soft-deleted', async () => {
    const { db, outbox } = makeHarness('cat-replace-general');
    const { parent, generalSubCategory } = await createParentCategory(outbox, db, {
      name: 'Travel',
      role: 'expense',
      icon: 'bus',
      color: '#3b82f6',
    });
    const flights = await createSubCategory(outbox, db, {
      parentId: parent.id,
      name: 'Flights',
      icon: 'bus',
      color: '#3b82f6',
    });

    // Soft-delete initial General directly via outbox so Flights becomes the sole active child.
    await outbox.softDeleteSyncedRecord('categories', generalSubCategory.id);
    const result = await archiveOrDeleteCategory(outbox, db, flights.id);
    expect(result.action).toBe('deleted');
    expect(result.autoCreatedGeneral).not.toBeNull();

    const activeSubs = (await db.categories.toArray()).filter(
      (c) => c.parentId === parent.id && c.deletedAt === null && !c.isArchived,
    );
    expect(activeSubs).toHaveLength(1);
    expect(activeSubs[0]?.name).toBe('General');
  });

  it('applies single-month Category Budget Reallocation strictly to active monthKey and reverts in M+1', async () => {
    const { db, outbox } = makeHarness('cat-reallocation');
    const wallet = await outbox.putSyncedRecord('wallets', {
      id: 'w-cash',
      name: 'মানিব্যাগ',
      icon: 'wallet',
      color: '#10b981',
      sortOrder: 0,
      isOnBudget: true,
      containerType: 'spending',
      isDefault: true,
      openingBalancePaisa: 1000000,
      openingEffectiveDate: '2026-12-01',
      isArchived: false,
    });
    const { parent } = await createParentCategory(outbox, db, {
      name: 'Daily',
      role: 'expense',
      icon: 'wallet',
      color: '#64748b',
    });
    const food = await createSubCategory(outbox, db, {
      parentId: parent.id,
      name: 'Food',
      icon: 'utensils',
      color: '#f97316',
      monthlyCapPaisa: 800000, // ৳8,000
    });
    const transport = await createSubCategory(outbox, db, {
      parentId: parent.id,
      name: 'Transport',
      icon: 'bus',
      color: '#3b82f6',
      monthlyCapPaisa: 200000, // ৳2,000
    });

    // Reject same sub-category and non-positive amount.
    await expect(
      createCategoryReallocation(outbox, db, {
        monthKey: '2026-12',
        fromSubCategoryId: food.id,
        toSubCategoryId: food.id,
        amountPaisa: 50000,
      }),
    ).rejects.toThrow(/different|itself/i);
    await expect(
      createCategoryReallocation(outbox, db, {
        monthKey: '2026-12',
        fromSubCategoryId: food.id,
        toSubCategoryId: transport.id,
        amountPaisa: 0,
      }),
    ).rejects.toThrow(/positive|greater than 0/i);

    const realloc = await createCategoryReallocation(outbox, db, {
      monthKey: '2026-12',
      fromSubCategoryId: food.id,
      toSubCategoryId: transport.id,
      amountPaisa: 50000, // ৳500
      note: 'Extra campus rides',
    });
    expect(realloc.monthKey).toBe('2026-12');

    const snapshot = emptySnapshot({
      wallets: [wallet],
      categories: await db.categories.toArray(),
      categoryReallocations: await db.categoryReallocations.toArray(),
    });

    const decCaps = computeCategoryCaps(snapshot, '2026-12');
    expect(decCaps.find((c) => c.subCategoryId === food.id)?.effectiveCapPaisa).toBe(750000);
    expect(decCaps.find((c) => c.subCategoryId === transport.id)?.effectiveCapPaisa).toBe(250000);

    // Reverts cleanly in M+1 (2027-01).
    const janCaps = computeCategoryCaps(snapshot, '2027-01');
    expect(janCaps.find((c) => c.subCategoryId === food.id)?.effectiveCapPaisa).toBe(800000);
    expect(janCaps.find((c) => c.subCategoryId === transport.id)?.effectiveCapPaisa).toBe(200000);

    // Zero wallet balance impact.
    const balances = computeWalletBalances(snapshot, { kind: 'month', monthKey: '2026-12' });
    expect(balances[0]?.balancePaisa).toBe(1000000);
  });
});

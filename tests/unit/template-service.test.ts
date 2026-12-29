import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db/index.ts';
import {
  createQuickTemplate,
  fireQuickTemplate,
  reorderQuickTemplates,
  softDeleteQuickTemplate,
  updateQuickTemplate,
} from '../../src/client/features/transactions/template-service.ts';
import { restoreDeletedTransaction } from '../../src/client/features/transactions/transaction-service.ts';
import { createSyncOutbox } from '../../src/client/sync/outbox.ts';
import type { Category, Wallet } from '../../src/shared/schema.ts';

const openDbs: FinPulseDatabase[] = [];
const BASE_ISO = '2026-12-30T04:00:00.000Z';

function makeHarness(name: string) {
  let tick = 0;
  let tok = 0;
  const db = createFinPulseDb(name, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  openDbs.push(db);
  const outbox = createSyncOutbox(db, {
    getDeviceId: () => Promise.resolve('dev-tpl-test'),
    now: () => {
      tick += 1000;
      return new Date(Date.parse(BASE_ISO) + tick);
    },
    idTokenFactory: () => {
      tok += 1;
      return `tok-${String(tok)}`;
    },
  });
  return { db, outbox };
}

async function seed(db: FinPulseDatabase) {
  const base = {
    createdAt: BASE_ISO,
    updatedAt: BASE_ISO,
    deletedAt: null,
    deviceId: 'dev-tpl-test',
    syncSeq: 0,
  };
  await db.wallets.bulkPut([
    {
      ...base,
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
    } satisfies Wallet,
    {
      ...base,
      id: 'w-savings',
      name: 'Savings Wallet',
      icon: 'piggy-bank',
      color: '#059669',
      sortOrder: 1,
      isOnBudget: false,
      containerType: 'savings',
      isDefault: false,
      openingBalancePaisa: 100000,
      openingEffectiveDate: '2026-12-01',
      isArchived: false,
    } satisfies Wallet,
  ]);
  await db.categories.bulkPut([
    {
      ...base,
      id: 'c-parent',
      name: 'General',
      parentId: null,
      role: 'expense',
      icon: 'circle',
      color: '#64748b',
      sortOrder: 0,
      monthlyCapPaisa: null,
      pinToHome: false,
      isArchived: false,
    } satisfies Category,
    {
      ...base,
      id: 'c-transport',
      name: 'Transport',
      parentId: 'c-parent',
      role: 'expense',
      icon: 'bus',
      color: '#0ea5e9',
      sortOrder: 0,
      monthlyCapPaisa: null,
      pinToHome: true,
      isArchived: false,
    } satisfies Category,
    {
      ...base,
      id: 'c-inc-parent',
      name: 'Income',
      parentId: null,
      role: 'income',
      icon: 'trending-up',
      color: '#10b981',
      sortOrder: 1,
      monthlyCapPaisa: null,
      pinToHome: false,
      isArchived: false,
    } satisfies Category,
    {
      ...base,
      id: 'c-tuition',
      name: 'Tuition',
      parentId: 'c-inc-parent',
      role: 'income',
      icon: 'graduation-cap',
      color: '#10b981',
      sortOrder: 0,
      monthlyCapPaisa: null,
      pinToHome: false,
      isArchived: false,
    } satisfies Category,
  ]);
}

afterEach(async () => {
  await Promise.all(openDbs.splice(0).map((db) => db.delete()));
});

describe('template-service', () => {
  it('supports CRUD, reorder, and 1-tap firing with normalized tags and Undo', async () => {
    const { db, outbox } = makeHarness('p6-templates');
    await seed(db);

    const t1 = await createQuickTemplate(outbox, db, {
      id: 'tpl-1',
      title: 'Varsity Rickshaw',
      kind: 'expense',
      amountPaisa: 3000,
      subCategoryId: 'c-transport',
      walletId: 'w-cash',
      necessity: 'essential',
      tags: ['#Campus', 'DAILY'],
      note: 'Gate to dept',
    });
    const t2 = await createQuickTemplate(outbox, db, {
      id: 'tpl-2',
      title: 'Tea & Singara',
      kind: 'expense',
      amountPaisa: 2500,
      subCategoryId: 'c-transport',
      walletId: 'w-cash',
      necessity: 'want',
      note: 'Afternoon snack',
    });

    expect(t1.tags).toEqual(['campus', 'daily']);
    expect(t1.sortOrder).toBe(0);
    expect(t2.sortOrder).toBe(1);

    await updateQuickTemplate(outbox, db, t2.id, { amountPaisa: 3500, title: 'Coffee' });
    expect((await db.quickTemplates.get(t2.id))?.amountPaisa).toBe(3500);

    await reorderQuickTemplates(outbox, db, [t2.id, t1.id]);
    expect((await db.quickTemplates.get(t2.id))?.sortOrder).toBe(0);
    expect((await db.quickTemplates.get(t1.id))?.sortOrder).toBe(1);

    // 1-tap fire creates timestamped row immediately
    const fired = await fireQuickTemplate(outbox, db, t1.id, { date: '2026-12-30' });
    expect(fired.transaction.totalAmountPaisa).toBe(3000);
    expect(fired.transaction.walletId).toBe('w-cash');
    expect(fired.transaction.subCategoryId).toBe('c-transport');
    expect(fired.transaction.necessity).toBe('essential');
    expect(fired.transaction.tags).toEqual(['campus', 'daily']);
    expect(fired.transaction.note).toBe('Gate to dept');

    // Fire again -> separate row
    const fired2 = await fireQuickTemplate(outbox, db, t1.id, { date: '2026-12-30' });
    expect(fired2.transaction.id).not.toBe(fired.transaction.id);
    expect(await db.transactions.count()).toBe(2);

    // Undo payload works seamlessly to soft-delete / restore fired template tx
    await outbox.softDeleteSyncedRecord('transactions', fired2.transaction.id);
    expect((await db.transactions.get(fired2.transaction.id))?.deletedAt).not.toBeNull();
    await restoreDeletedTransaction(outbox, db, {
      transactionId: fired2.transaction.id,
      kind: 'expense',
      label: 'Template undone',
      restorableRefs: [{ table: 'transactions', id: fired2.transaction.id }],
    });
    expect((await db.transactions.get(fired2.transaction.id))?.deletedAt).toBeNull();

    // Soft delete template
    await softDeleteQuickTemplate(outbox, t2.id);
    expect((await db.quickTemplates.get(t2.id))?.deletedAt).not.toBeNull();
  });

  it('rejects expense templates targeting Off-Budget wallets while allowing income templates', async () => {
    const { db, outbox } = makeHarness('p6-templates-wallet-rule');
    await seed(db);

    await expect(
      createQuickTemplate(outbox, db, {
        title: 'Bad Off-Budget Expense',
        kind: 'expense',
        amountPaisa: 1000,
        subCategoryId: 'c-transport',
        walletId: 'w-savings',
      }),
    ).rejects.toThrow(/on-budget/i);

    const incomeTpl = await createQuickTemplate(outbox, db, {
      id: 'tpl-inc-1',
      title: 'Direct Savings Tuition',
      kind: 'income',
      amountPaisa: 500000,
      subCategoryId: 'c-tuition',
      walletId: 'w-savings',
    });
    const fired = await fireQuickTemplate(outbox, db, incomeTpl.id, { date: '2026-12-30' });
    expect(fired.transaction.kind).toBe('income');
    expect(fired.transaction.walletId).toBe('w-savings');
  });
});

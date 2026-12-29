import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db/index.ts';
import type { TransactionLifecycleHooks } from '../../src/client/features/transactions/transaction-hooks.ts';
import {
  accumulatePresetAmountInput,
  computeSplitRemainingPaisa,
  createExpenseTransaction,
  getTodayEntriesForSubCategory,
  resolveDefaultExpenseWallet,
  restoreDeletedTransaction,
  softDeleteTransactionWithLinks,
  updatePresetAmounts,
  updateTransaction,
} from '../../src/client/features/transactions/transaction-service.ts';
import {
  createTransferWithOptionalFee,
  getLinkedFeeTransactions,
} from '../../src/client/features/transfers/transfer-service.ts';
import { createSyncOutbox } from '../../src/client/sync/outbox.ts';
import { evaluateExpressionToPaisa } from '../../src/shared/calculator.ts';
import { APP_PREFERENCES_SINGLETON_ID } from '../../src/shared/constants.ts';
import type { Category, Wallet } from '../../src/shared/schema.ts';

const openDbs: FinPulseDatabase[] = [];
const BASE_ISO = '2026-12-30T03:00:00.000Z';

function makeHarness(name: string) {
  let tick = 0;
  let tok = 0;
  const db = createFinPulseDb(name, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  openDbs.push(db);
  const outbox = createSyncOutbox(db, {
    getDeviceId: () => Promise.resolve('dev-p6-test'),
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

function makeWallet(
  overrides: Partial<Wallet> & Pick<Wallet, 'id' | 'name' | 'isOnBudget' | 'containerType'>,
): Wallet {
  return {
    createdAt: BASE_ISO,
    updatedAt: BASE_ISO,
    deletedAt: null,
    deviceId: 'dev-p6-test',
    syncSeq: 0,
    icon: 'wallet',
    color: '#10b981',
    sortOrder: 0,
    isDefault: false,
    openingBalancePaisa: 0,
    openingEffectiveDate: '2026-12-01',
    isArchived: false,
    ...overrides,
  };
}

function makeCategory(
  overrides: Partial<Category> & Pick<Category, 'id' | 'name' | 'parentId' | 'role'>,
): Category {
  return {
    createdAt: BASE_ISO,
    updatedAt: BASE_ISO,
    deletedAt: null,
    deviceId: 'dev-p6-test',
    syncSeq: 0,
    icon: 'bus',
    color: '#0ea5e9',
    sortOrder: 0,
    monthlyCapPaisa: null,
    pinToHome: false,
    isArchived: false,
    ...overrides,
  };
}

async function seedStandardData(db: FinPulseDatabase) {
  await db.wallets.bulkPut([
    makeWallet({
      id: 'w-cash',
      name: 'মানিব্যাগ',
      isOnBudget: true,
      containerType: 'spending',
      isDefault: true,
      openingBalancePaisa: 50000,
      sortOrder: 0,
    }),
    makeWallet({
      id: 'w-bkash',
      name: 'বিকাশ',
      isOnBudget: true,
      containerType: 'spending',
      openingBalancePaisa: 20000,
      sortOrder: 1,
    }),
    makeWallet({
      id: 'w-savings',
      name: 'Savings Wallet',
      isOnBudget: false,
      containerType: 'savings',
      openingBalancePaisa: 4700000,
      sortOrder: 2,
    }),
  ]);
  await db.categories.bulkPut([
    makeCategory({ id: 'c-general', name: 'General', parentId: null, role: 'expense' }),
    makeCategory({
      id: 'c-transport',
      name: 'Transport',
      parentId: 'c-general',
      role: 'expense',
      pinToHome: true,
    }),
    makeCategory({
      id: 'c-food',
      name: 'Food',
      parentId: 'c-general',
      role: 'expense',
      pinToHome: true,
    }),
    makeCategory({
      id: 'c-personal',
      name: 'Personal Care',
      parentId: 'c-general',
      role: 'expense',
    }),
    makeCategory({
      id: 'c-fees',
      name: 'Fees/Charges',
      parentId: 'c-general',
      role: 'expense',
    }),
    makeCategory({ id: 'c-income', name: 'Income', parentId: null, role: 'income' }),
    makeCategory({ id: 'c-tuition', name: 'Tuition', parentId: 'c-income', role: 'income' }),
  ]);
}

afterEach(async () => {
  await Promise.all(openDbs.splice(0).map((db) => db.delete()));
});

describe('transaction-service', () => {
  it('completes Journey 2: 3 offline transport entries, calculator 20+35+15 -> 7000 paisa, +৳20 preset, Mini-Log edit/delete, and pending sync count', async () => {
    const { db, outbox } = makeHarness('p6-journey-2');
    await seedStandardData(db);

    const calc = evaluateExpressionToPaisa('20+35+15');
    expect(calc).toEqual({ ok: true, paisa: 7000 });

    const r1 = await createExpenseTransaction(outbox, db, {
      id: 'tx-r1',
      walletId: 'w-cash',
      totalAmountPaisa: 3000, // ৳30
      subCategoryId: 'c-transport',
      date: '2026-12-30',
      note: 'Morning rickshaw',
      tags: ['#Varsity', 'daily', 'VARSITY'],
    });
    expect(r1.transaction.necessity).toBe('essential');
    expect(r1.transaction.tags).toEqual(['varsity', 'daily']);

    const afterPreset = accumulatePresetAmountInput('', 2000);
    expect(afterPreset).toBe('20');
    const r2 = await createExpenseTransaction(outbox, db, {
      id: 'tx-r2',
      walletId: 'w-cash',
      totalAmountPaisa: 2000, // ৳20 preset
      subCategoryId: 'c-transport',
      date: '2026-12-30',
      note: 'Return rickshaw',
    });

    const r3 = await createExpenseTransaction(outbox, db, {
      id: 'tx-r3',
      walletId: 'w-cash',
      totalAmountPaisa: calc.ok ? calc.paisa : 0, // ৳70 from 20+35+15
      subCategoryId: 'c-transport',
      date: '2026-12-30',
      note: 'Evening commute',
    });

    expect(r2.transaction.totalAmountPaisa).toBe(2000);
    expect(r3.transaction.totalAmountPaisa).toBe(7000);

    // 3 separate timestamped rows created and queued in outbox
    expect(await outbox.countDirtyEntries()).toBe(3);

    const txsBefore = await db.transactions.toArray();
    const miniBefore = getTodayEntriesForSubCategory(txsBefore, [], 'c-transport', '2026-12-30');
    expect(miniBefore.entries).toHaveLength(3);
    expect(miniBefore.totalPaisa).toBe(12000); // 30 + 20 + 70 = ৳120

    // Edit entry r2 from ৳20 to ৳25 via Mini-Log
    await updateTransaction(outbox, db, {
      id: 'tx-r2',
      walletId: 'w-cash',
      totalAmountPaisa: 2500,
      subCategoryId: 'c-transport',
      date: '2026-12-30',
      necessity: 'want',
      note: 'Return CNG',
    });

    const miniAfterEdit = getTodayEntriesForSubCategory(
      await db.transactions.toArray(),
      [],
      'c-transport',
      '2026-12-30',
    );
    expect(miniAfterEdit.totalPaisa).toBe(12500); // 30 + 25 + 70 = ৳125

    // Delete entry r1 and verify Today's Total drops immediately
    const undoPayload = await softDeleteTransactionWithLinks(outbox, db, 'tx-r1');
    expect(undoPayload).not.toBeNull();
    const miniAfterDelete = getTodayEntriesForSubCategory(
      await db.transactions.toArray(),
      [],
      'c-transport',
      '2026-12-30',
    );
    expect(miniAfterDelete.entries).toHaveLength(2);
    expect(miniAfterDelete.totalPaisa).toBe(9500); // 25 + 70 = ৳95

    // Restore via 5s Undo restores exact original total
    if (undoPayload !== null) {
      await restoreDeletedTransaction(outbox, db, undoPayload);
    }
    const miniAfterUndo = getTodayEntriesForSubCategory(
      await db.transactions.toArray(),
      [],
      'c-transport',
      '2026-12-30',
    );
    expect(miniAfterUndo.entries).toHaveLength(3);
    expect(miniAfterUndo.totalPaisa).toBe(12500);
  });

  it('accumulates preset chips cleanly on empty, zero, plain numbers, and valid expressions', () => {
    expect(accumulatePresetAmountInput('', 2000)).toBe('20');
    expect(accumulatePresetAmountInput('0', 3000)).toBe('30');
    expect(accumulatePresetAmountInput('20', 3000)).toBe('50');
    expect(accumulatePresetAmountInput('20+35', 1500)).toBe('70');
    expect(accumulatePresetAmountInput('12.50', 2000)).toBe('32.50');
    expect(accumulatePresetAmountInput('bad++input', 2000)).toBe('20');
  });

  it('enforces On-Budget wallets for general expenses and prefers default On-Budget wallet', async () => {
    const { db, outbox } = makeHarness('p6-on-budget');
    await seedStandardData(db);

    const wallets = await db.wallets.toArray();
    expect(resolveDefaultExpenseWallet(wallets)?.id).toBe('w-cash');

    // If default is Off-Budget, fallback to first active On-Budget wallet
    await db.wallets.update('w-cash', { isDefault: false });
    await db.wallets.update('w-savings', { isDefault: true });
    expect(resolveDefaultExpenseWallet(await db.wallets.toArray())?.id).toBe('w-cash');

    await expect(
      createExpenseTransaction(outbox, db, {
        walletId: 'w-savings',
        totalAmountPaisa: 1000,
        subCategoryId: 'c-food',
        date: '2026-12-30',
      }),
    ).rejects.toThrow(/on-budget/i);
  });

  it('validates and saves atomic split receipts, edits lines, collapses to 1 line, and handles split Undo', async () => {
    const { db, outbox } = makeHarness('p6-splits');
    await seedStandardData(db);

    expect(
      computeSplitRemainingPaisa(80000, [{ amountPaisa: 50000 }, { amountPaisa: 25000 }]),
    ).toBe(5000);

    // Remaining != 0 must reject without writing partial rows
    await expect(
      createExpenseTransaction(outbox, db, {
        id: 'tx-bad-split',
        walletId: 'w-cash',
        totalAmountPaisa: 80000,
        date: '2026-12-30',
        isSplit: true,
        splits: [
          { subCategoryId: 'c-food', amountPaisa: 50000, necessity: 'essential' },
          { subCategoryId: 'c-personal', amountPaisa: 25000, necessity: 'want' },
        ],
      }),
    ).rejects.toThrow(/remaining/i);
    expect(await db.transactions.count()).toBe(0);
    expect(await db.transactionSplits.count()).toBe(0);

    // < 2 split lines must reject
    await expect(
      createExpenseTransaction(outbox, db, {
        id: 'tx-one-split',
        walletId: 'w-cash',
        totalAmountPaisa: 50000,
        date: '2026-12-30',
        isSplit: true,
        splits: [{ subCategoryId: 'c-food', amountPaisa: 50000, necessity: 'essential' }],
      }),
    ).rejects.toThrow(/at least 2/i);

    // Valid split: ৳500 Food (Essential) + ৳300 Personal Care (Want) = ৳800
    const created = await createExpenseTransaction(outbox, db, {
      id: 'tx-supermarket',
      walletId: 'w-cash',
      totalAmountPaisa: 80000,
      date: '2026-12-30',
      note: 'Supermarket receipt',
      tags: ['groceries'],
      isSplit: true,
      splits: [
        {
          id: 'sp-1',
          subCategoryId: 'c-food',
          amountPaisa: 50000,
          necessity: 'essential',
          tags: ['kitchen'],
          note: 'Rice & veggies',
        },
        {
          id: 'sp-2',
          subCategoryId: 'c-personal',
          amountPaisa: 30000,
          necessity: 'want',
          tags: ['soap'],
          note: 'Shampoo',
        },
      ],
    });
    expect(created.transaction.isSplit).toBe(true);
    expect(created.transaction.subCategoryId).toBeNull();
    expect(created.splits).toHaveLength(2);

    // Today's Mini-Log for Food sees strictly the ৳500 split line (never double-counted ৳800)
    const foodMini = getTodayEntriesForSubCategory(
      await db.transactions.toArray(),
      await db.transactionSplits.toArray(),
      'c-food',
      '2026-12-30',
    );
    expect(foodMini.totalPaisa).toBe(50000);
    expect(foodMini.entries[0]?.transactionId).toBe('tx-supermarket');
    expect(foodMini.entries[0]?.isSplitLine).toBe(true);

    // Soft-delete split header cascades to both splits; Undo restores header + both splits atomically
    const deletePayload = await softDeleteTransactionWithLinks(outbox, db, 'tx-supermarket');
    expect(deletePayload?.restorableRefs).toHaveLength(3);
    expect((await db.transactionSplits.toArray()).filter((s) => s.deletedAt === null)).toHaveLength(
      0,
    );

    if (deletePayload !== null) {
      await restoreDeletedTransaction(outbox, db, deletePayload);
    }
    expect((await db.transactionSplits.toArray()).filter((s) => s.deletedAt === null)).toHaveLength(
      2,
    );

    // Collapse split back to 1 line converts to non-split cleanly & soft-deletes old child splits
    const collapsed = await updateTransaction(outbox, db, {
      id: 'tx-supermarket',
      walletId: 'w-cash',
      totalAmountPaisa: 80000,
      date: '2026-12-30',
      note: 'Supermarket receipt',
      isSplit: false,
      subCategoryId: 'c-food',
      necessity: 'essential',
      tags: ['groceries', 'kitchen'],
    });
    expect(collapsed.transaction.isSplit).toBe(false);
    expect(collapsed.transaction.subCategoryId).toBe('c-food');
    expect(collapsed.splits).toHaveLength(0);
    const activeSplits = (await db.transactionSplits.toArray()).filter((s) => s.deletedAt === null);
    expect(activeSplits).toHaveLength(0);
    expect(await db.transactionSplits.count()).toBe(2); // retained as soft-deleted tombstones
  });

  it('soft-deletes transfer + linked fee pair and restores both atomically on Undo', async () => {
    const { db, outbox } = makeHarness('p6-transfer-undo');
    await seedStandardData(db);

    const wallets = await db.wallets.toArray();
    const cash = wallets.find((w) => w.id === 'w-cash');
    const bkash = wallets.find((w) => w.id === 'w-bkash');
    if (cash === undefined || bkash === undefined) {
      throw new Error('Expected seeded wallets.');
    }

    await createTransferWithOptionalFee(outbox, {
      transferId: 'tx-tr-1',
      feeTransactionId: 'tx-fee-1',
      sourceWallet: bkash,
      targetWallet: cash,
      amountPaisa: 100000,
      date: '2026-12-30',
      note: 'Cash out',
      fee: {
        amountPaisa: 1850,
        subCategoryId: 'c-fees',
        wallet: bkash,
      },
    });

    const payload = await softDeleteTransactionWithLinks(outbox, db, 'tx-tr-1');
    expect(payload).not.toBeNull();
    expect(payload?.kind).toBe('transfer');
    expect(payload?.linkedFeeIds).toEqual(['tx-fee-1']);
    expect((await db.transactions.get('tx-tr-1'))?.deletedAt).not.toBeNull();
    expect((await db.transactions.get('tx-fee-1'))?.deletedAt).not.toBeNull();

    if (payload !== null) {
      await restoreDeletedTransaction(outbox, db, payload);
    }
    expect((await db.transactions.get('tx-tr-1'))?.deletedAt).toBeNull();
    const restoredFees = getLinkedFeeTransactions(await db.transactions.toArray(), 'tx-tr-1');
    expect(restoredFees).toHaveLength(1);
    expect(restoredFees[0]?.totalAmountPaisa).toBe(1850);
  });

  it('invokes lifecycle hooks on save, delete, and restore for Phases 7 & 8', async () => {
    const { db, outbox } = makeHarness('p6-hooks');
    await seedStandardData(db);

    const hooks: TransactionLifecycleHooks = {
      onAfterSave: vi.fn(),
      onBeforeDelete: vi.fn(),
      onAfterDelete: vi.fn(),
      onAfterRestore: vi.fn(),
    };

    await createExpenseTransaction(
      outbox,
      db,
      {
        id: 'tx-hook-1',
        walletId: 'w-cash',
        totalAmountPaisa: 5000,
        subCategoryId: 'c-food',
        date: '2026-12-30',
      },
      hooks,
    );
    expect(hooks.onAfterSave).toHaveBeenCalledTimes(1);

    const payload = await softDeleteTransactionWithLinks(outbox, db, 'tx-hook-1', hooks);
    expect(hooks.onBeforeDelete).toHaveBeenCalledTimes(1);
    expect(hooks.onAfterDelete).toHaveBeenCalledTimes(1);

    if (payload !== null) {
      await restoreDeletedTransaction(outbox, db, payload, hooks);
    }
    expect(hooks.onAfterRestore).toHaveBeenCalledTimes(1);
  });

  it('persists configurable Quick-Add preset amounts into appPreferences singleton', async () => {
    const { db, outbox } = makeHarness('p6-presets');
    const saved = await updatePresetAmounts(outbox, db, [1500, 2500, 5000, 15000]);
    expect(saved.id).toBe(APP_PREFERENCES_SINGLETON_ID);
    expect(saved.presetAmountsPaisa).toEqual([1500, 2500, 5000, 15000]);

    await expect(updatePresetAmounts(outbox, db, [])).rejects.toThrow(/at least one/i);
    await expect(updatePresetAmounts(outbox, db, [0, 2000])).rejects.toThrow(/greater than 0/i);
  });
});

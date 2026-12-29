import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db/index.ts';
import {
  computeTransferImpactPreview,
  createTransferWithOptionalFee,
  findDefaultFeeSubCategory,
  getLinkedFeeTransactions,
  restoreTransferWithFeeCascade,
  softDeleteTransferWithFeeCascade,
  updateTransferWithOptionalFee,
} from '../../src/client/features/transfers/transfer-service.ts';
import { createSyncOutbox } from '../../src/client/sync/outbox.ts';
import {
  computeMonthlyCashflowAndSavings,
  computeNetWorth,
} from '../../src/shared/accounting/index.ts';
import type { AccountingSnapshot } from '../../src/shared/accounting/types.ts';
import type { Category, Wallet } from '../../src/shared/schema.ts';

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

function makeWallet(
  overrides: Partial<Wallet> &
    Pick<Wallet, 'id' | 'name' | 'isOnBudget' | 'containerType' | 'openingBalancePaisa'>,
) {
  return {
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    deletedAt: null,
    deviceId: 'dev-test-1',
    syncSeq: 0,
    icon: 'wallet',
    color: '#10b981',
    sortOrder: 0,
    isDefault: false,
    openingEffectiveDate: '2026-12-01',
    isArchived: false,
    ...overrides,
  } satisfies Wallet;
}

function makeCategory(
  overrides: Partial<Category> & Pick<Category, 'id' | 'name' | 'parentId' | 'role'>,
): Category {
  return {
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    deletedAt: null,
    deviceId: 'dev-test-1',
    syncSeq: 0,
    icon: 'receipt',
    color: '#f59e0b',
    sortOrder: 0,
    monthlyCapPaisa: null,
    pinToHome: false,
    isArchived: false,
    ...overrides,
  };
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

describe('transfer-service', () => {
  const cash = makeWallet({
    id: 'w-cash',
    name: 'মানিব্যাগ',
    isOnBudget: true,
    containerType: 'spending',
    isDefault: true,
    openingBalancePaisa: 500000, // ৳5,000
  });
  const bkash = makeWallet({
    id: 'w-bkash',
    name: 'bKash',
    isOnBudget: true,
    containerType: 'spending',
    openingBalancePaisa: 200000, // ৳2,000
  });
  const savings = makeWallet({
    id: 'w-savings',
    name: 'Savings Wallet',
    isOnBudget: false,
    containerType: 'savings',
    openingBalancePaisa: 1000000, // ৳10,000
  });
  const investment = makeWallet({
    id: 'w-invest',
    name: 'Mutual Fund',
    isOnBudget: false,
    containerType: 'investment',
    openingBalancePaisa: 800000, // ৳8,000
  });
  const parentCat = makeCategory({
    id: 'cat-gen',
    name: 'General',
    parentId: null,
    role: 'expense',
  });
  const feesCat = makeCategory({
    id: 'cat-fees',
    name: 'Fees/Charges',
    parentId: 'cat-gen',
    role: 'expense',
  });

  it('blocks identical source/target wallets and non-positive transfer amounts', async () => {
    const { db, outbox } = makeHarness('tx-invalid');
    await outbox.putSyncedRecordsBatch([
      { table: 'wallets', record: cash },
      { table: 'categories', record: parentCat },
      { table: 'categories', record: feesCat },
    ]);

    await expect(
      createTransferWithOptionalFee(outbox, {
        sourceWallet: cash,
        targetWallet: cash,
        amountPaisa: 10000,
        date: '2026-12-10',
        occurredAt: FIXED_NOW,
      }),
    ).rejects.toThrow(/different|same/i);

    await expect(
      createTransferWithOptionalFee(outbox, {
        sourceWallet: cash,
        targetWallet: bkash,
        amountPaisa: 0,
        date: '2026-12-10',
        occurredAt: FIXED_NOW,
      }),
    ).rejects.toThrow(/positive|greater than 0/i);

    expect(await db.transactions.count()).toBe(0);
  });

  it('matches Phase 3 engine across ALL 4 transfer matrix rows (incl. Savings & Investment)', async () => {
    const cases: Array<{
      name: string;
      source: Wallet;
      target: Wallet;
      amount: number;
      expectedOnBudgetDelta: number;
      expectedLiquidDelta: number;
      expectedInvestDelta: number;
      expectedMonthlySavingsDelta: number;
      expectedTotalWealthDelta: number;
    }> = [
      {
        name: 'On -> On (Cash -> bKash)',
        source: cash,
        target: bkash,
        amount: 50000,
        expectedOnBudgetDelta: 0,
        expectedLiquidDelta: 0,
        expectedInvestDelta: 0,
        expectedMonthlySavingsDelta: 0,
        expectedTotalWealthDelta: 0,
      },
      {
        name: 'On -> Off Savings (Cash -> Savings)',
        source: cash,
        target: savings,
        amount: 100000,
        expectedOnBudgetDelta: -100000,
        expectedLiquidDelta: 100000,
        expectedInvestDelta: 0,
        expectedMonthlySavingsDelta: 100000,
        expectedTotalWealthDelta: 100000,
      },
      {
        name: 'On -> Off Investment (Cash -> Mutual Fund)',
        source: cash,
        target: investment,
        amount: 80000,
        expectedOnBudgetDelta: -80000,
        expectedLiquidDelta: 0,
        expectedInvestDelta: 80000,
        expectedMonthlySavingsDelta: 80000,
        expectedTotalWealthDelta: 80000,
      },
      {
        name: 'Off Savings -> On (Savings -> Cash)',
        source: savings,
        target: cash,
        amount: 40000,
        expectedOnBudgetDelta: 40000,
        expectedLiquidDelta: -40000,
        expectedInvestDelta: 0,
        expectedMonthlySavingsDelta: -40000,
        expectedTotalWealthDelta: -40000,
      },
      {
        name: 'Off Investment -> On (Mutual Fund -> Cash)',
        source: investment,
        target: cash,
        amount: 30000,
        expectedOnBudgetDelta: 30000,
        expectedLiquidDelta: 0,
        expectedInvestDelta: -30000,
        expectedMonthlySavingsDelta: -30000,
        expectedTotalWealthDelta: -30000,
      },
      {
        name: 'Off -> Off (Savings -> Investment)',
        source: savings,
        target: investment,
        amount: 60000,
        expectedOnBudgetDelta: 0,
        expectedLiquidDelta: -60000,
        expectedInvestDelta: 60000,
        expectedMonthlySavingsDelta: 0,
        expectedTotalWealthDelta: 0,
      },
    ];

    const baseOnBudget = 700000;
    const baseLiquid = 1000000;
    const baseInvest = 800000;
    const baseWealth = 1800000;

    for (const tc of cases) {
      const preview = computeTransferImpactPreview({
        sourceWallet: tc.source,
        targetWallet: tc.target,
        amountPaisa: tc.amount,
      });
      expect(preview.onBudgetDeltaPaisa, tc.name).toBe(tc.expectedOnBudgetDelta);
      expect(preview.liquidSavingsDeltaPaisa, tc.name).toBe(tc.expectedLiquidDelta);
      expect(preview.investmentsDeltaPaisa, tc.name).toBe(tc.expectedInvestDelta);
      expect(preview.monthlySavingsDeltaPaisa, tc.name).toBe(tc.expectedMonthlySavingsDelta);
      expect(preview.totalWealthDeltaPaisa, tc.name).toBe(tc.expectedTotalWealthDelta);

      const { db, outbox } = makeHarness(`matrix-${tc.name.replaceAll(/[^a-z0-9]/gi, '')}`);
      const res = await createTransferWithOptionalFee(outbox, {
        sourceWallet: tc.source,
        targetWallet: tc.target,
        amountPaisa: tc.amount,
        date: '2026-12-12',
        occurredAt: FIXED_NOW,
      });

      const snapshot = emptySnapshot({
        wallets: [cash, bkash, savings, investment],
        transactions: [res.transfer],
      });
      const cf = computeMonthlyCashflowAndSavings(snapshot, '2026-12');
      const nw = computeNetWorth(snapshot, { kind: 'month', monthKey: '2026-12' });

      expect(nw.onBudgetTotalPaisa - baseOnBudget, tc.name).toBe(tc.expectedOnBudgetDelta);
      expect(nw.liquidSavingsBalancePaisa - baseLiquid, tc.name).toBe(tc.expectedLiquidDelta);
      expect(nw.investmentsBalancePaisa - baseInvest, tc.name).toBe(tc.expectedInvestDelta);
      expect(cf.savings.netSavingsPaisa, tc.name).toBe(tc.expectedMonthlySavingsDelta);
      expect(nw.totalWealthSavingsPaisa - baseWealth, tc.name).toBe(tc.expectedTotalWealthDelta);
      expect(cf.conservation.reconciliationDriftPaisa, tc.name).toBe(0);
      expect(await db.transactions.count()).toBe(1);
    }
  });

  it('creates inline Transfer Fee defaulting to Source, handles On-Budget vs Off-Budget fee rules, and cascades edit/soft-delete/restore', async () => {
    const { db, outbox } = makeHarness('tx-fee-cascade');
    await outbox.putSyncedRecordsBatch([
      { table: 'wallets', record: bkash },
      { table: 'wallets', record: cash },
      { table: 'wallets', record: savings },
      { table: 'categories', record: parentCat },
      { table: 'categories', record: feesCat },
    ]);

    expect(findDefaultFeeSubCategory([parentCat, feesCat])?.id).toBe(feesCat.id);

    // 1. On -> On transfer with ৳18.50 fee defaulting to source (bKash, On-Budget).
    const created = await createTransferWithOptionalFee(outbox, {
      sourceWallet: bkash,
      targetWallet: cash,
      amountPaisa: 100000, // ৳1,000
      date: '2026-12-12',
      occurredAt: FIXED_NOW,
      fee: {
        amountPaisa: 1850, // ৳18.50
        subCategoryId: feesCat.id,
      },
      note: 'bKash cash-out',
    });

    expect(created.feeTransaction).not.toBeNull();
    expect(created.feeTransaction?.walletId).toBe(bkash.id); // defaulted to Source
    expect(created.feeTransaction?.linkedParentTransactionId).toBe(created.transfer.id);
    expect(created.feeTransaction?.subCategoryId).toBe(feesCat.id);
    expect(created.feeTransaction?.totalAmountPaisa).toBe(1850);

    let snap = emptySnapshot({
      wallets: [cash, bkash, savings],
      categories: [parentCat, feesCat],
      transactions: await db.transactions.toArray(),
    });
    let cf = computeMonthlyCashflowAndSavings(snap, '2026-12');
    expect(cf.onBudgetExpensePaisa).toBe(1850);
    expect(cf.closingOnBudgetBalancePaisa).toBe(700000 - 1850);

    // 2. Cascade edit: switch source to Off-Budget Savings & fee wallet to Savings -> fee hits Withdrawn, NOT OnBudgetExpense!
    const previewOffFee = computeTransferImpactPreview({
      sourceWallet: savings,
      targetWallet: cash,
      amountPaisa: 100000,
      feeAmountPaisa: 2000,
      feeWallet: savings,
    });
    expect(previewOffFee.feeImpactsOnBudgetExpense).toBe(false);
    expect(previewOffFee.feeImpactsMonthlySavings).toBe(true);
    expect(previewOffFee.monthlySavingsDeltaPaisa).toBe(-102000);
    expect(previewOffFee.totalWealthDeltaPaisa).toBe(-102000);

    const edited = await updateTransferWithOptionalFee(outbox, db, {
      transferId: created.transfer.id,
      sourceWallet: savings,
      targetWallet: cash,
      amountPaisa: 100000,
      date: '2026-12-13',
      fee: {
        amountPaisa: 2000,
        wallet: savings,
        subCategoryId: feesCat.id,
      },
      note: 'Updated bank transfer',
    });
    expect(edited.feeTransaction?.date).toBe('2026-12-13');
    expect(edited.feeTransaction?.walletId).toBe(savings.id);
    expect(edited.feeTransaction?.totalAmountPaisa).toBe(2000);

    snap = emptySnapshot({
      wallets: [cash, bkash, savings],
      categories: [parentCat, feesCat],
      transactions: await db.transactions.toArray(),
    });
    cf = computeMonthlyCashflowAndSavings(snap, '2026-12');
    expect(cf.onBudgetExpensePaisa).toBe(0);
    expect(cf.savings.withdrawnThisMonthPaisa).toBe(102000);
    expect(cf.savings.offBudgetChargesFromLiquidSavingsPaisa).toBe(2000);
    expect(cf.conservation.reconciliationDriftPaisa).toBe(0);

    // 3. Cascade soft-delete removes BOTH transfer and linked fee atomically.
    const linkedBeforeDelete = getLinkedFeeTransactions(
      await db.transactions.toArray(),
      created.transfer.id,
    );
    expect(linkedBeforeDelete).toHaveLength(1);

    const deletedIds = await softDeleteTransferWithFeeCascade(outbox, db, created.transfer.id);
    expect(deletedIds).toHaveLength(2);
    expect((await db.transactions.get(created.transfer.id))?.deletedAt).not.toBeNull();
    expect((await db.transactions.get(edited.feeTransaction?.id ?? ''))?.deletedAt).not.toBeNull();

    // 4. Atomic restore brings BOTH back cleanly.
    const restoredIds = await restoreTransferWithFeeCascade(outbox, db, created.transfer.id, [
      edited.feeTransaction?.id ?? '',
    ]);
    expect(restoredIds).toHaveLength(2);
    expect((await db.transactions.get(created.transfer.id))?.deletedAt).toBeNull();
    expect((await db.transactions.get(edited.feeTransaction?.id ?? ''))?.deletedAt).toBeNull();

    // 5. Clearing fee to null/0 during edit soft-deletes the linked fee while keeping transfer active.
    const feeCleared = await updateTransferWithOptionalFee(outbox, db, {
      transferId: created.transfer.id,
      sourceWallet: savings,
      targetWallet: cash,
      amountPaisa: 50000,
      date: '2026-12-13',
      fee: null,
    });
    expect(feeCleared.feeTransaction).toBeNull();
    expect(feeCleared.removedFeeIds).toEqual([edited.feeTransaction?.id]);
    expect((await db.transactions.get(created.transfer.id))?.deletedAt).toBeNull();
    expect((await db.transactions.get(edited.feeTransaction?.id ?? ''))?.deletedAt).not.toBeNull();

    // Every mutation marked dirty in outbox.
    expect(await outbox.countDirtyEntries()).toBeGreaterThanOrEqual(7);
  });
});

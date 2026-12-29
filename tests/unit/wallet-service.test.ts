import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db/index.ts';
import {
  archiveOrDeleteWallet,
  createWallet,
  getSelectableWallets,
  reconcileWalletBalance,
  reorderWallets,
  unarchiveWallet,
  updateWallet,
} from '../../src/client/features/wallets/wallet-service.ts';
import { createSyncOutbox } from '../../src/client/sync/outbox.ts';
import {
  computeMonthlyCashflowAndSavings,
  computeNetWorth,
  computeWalletBalances,
} from '../../src/shared/accounting/index.ts';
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

describe('wallet-service', () => {
  it('supports Bengali UTF-8 names, enforces isOnBudget <-> containerType invariant, and dirties outbox', async () => {
    const { db, outbox } = makeHarness('wallet-utf8-constraint');

    const cash = await createWallet(outbox, db, {
      name: 'মানিব্যাগ',
      icon: 'wallet',
      color: '#10b981',
      isOnBudget: true,
      containerType: 'spending',
      openingBalancePaisa: 30000,
      openingEffectiveDate: '2026-12-01',
    });
    expect(cash.name).toBe('মানিব্যাগ');
    expect(cash.isDefault).toBe(true); // First active wallet auto-promoted to Default.

    // Contradictory On-Budget + savings must be rejected.
    await expect(
      createWallet(outbox, db, {
        name: 'Bad On-Budget',
        icon: 'wallet',
        color: '#10b981',
        isOnBudget: true,
        containerType: 'savings',
        openingBalancePaisa: 0,
        openingEffectiveDate: '2026-12-01',
      }),
    ).rejects.toThrow(/spending|on-budget/i);

    // Contradictory Off-Budget + spending must be rejected.
    await expect(
      createWallet(outbox, db, {
        name: 'Bad Off-Budget',
        icon: 'piggy-bank',
        color: '#059669',
        isOnBudget: false,
        containerType: 'spending',
        openingBalancePaisa: 0,
        openingEffectiveDate: '2026-12-01',
      }),
    ).rejects.toThrow(/savings|investment|off-budget/i);

    const savings = await createWallet(outbox, db, {
      name: 'Savings Wallet',
      icon: 'piggy-bank',
      color: '#059669',
      isOnBudget: false,
      containerType: 'savings',
      openingBalancePaisa: 4700000,
      openingEffectiveDate: '2026-12-01',
    });
    expect(savings.isDefault).toBe(false);
    expect(savings.containerType).toBe('savings');
    expect(await outbox.countDirtyEntries()).toBe(2);

    await expect(updateWallet(outbox, db, savings.id, { isOnBudget: true })).rejects.toThrow(
      /spending|on-budget/i,
    );
  });

  it('enforces a single Default wallet across create, update, and archive promotion', async () => {
    const { db, outbox } = makeHarness('wallet-single-default');
    const cash = await createWallet(outbox, db, {
      name: 'মানিব্যাগ',
      icon: 'wallet',
      color: '#10b981',
      isOnBudget: true,
      containerType: 'spending',
      openingBalancePaisa: 30000,
      openingEffectiveDate: '2026-12-01',
    });
    const bkash = await createWallet(outbox, db, {
      name: 'বিকাশ',
      icon: 'smartphone',
      color: '#e11d48',
      isOnBudget: true,
      containerType: 'spending',
      isDefault: true,
      openingBalancePaisa: 20000,
      openingEffectiveDate: '2026-12-01',
    });

    expect((await db.wallets.get(cash.id))?.isDefault).toBe(false);
    expect((await db.wallets.get(bkash.id))?.isDefault).toBe(true);

    // Explicitly unsetting the sole default wallet is blocked.
    await expect(updateWallet(outbox, db, bkash.id, { isDefault: false })).rejects.toThrow(
      /default/i,
    );

    // Reference bKash with a transaction, then archive it -> Cash should auto-promote to Default.
    await outbox.putSyncedRecord('transactions', {
      id: 'tx-ref',
      kind: 'balance_adjustment',
      date: '2026-12-10',
      occurredAt: FIXED_NOW,
      totalAmountPaisa: 1000,
      walletId: bkash.id,
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: null,
      isSplit: false,
      necessity: 'essential',
      tags: [],
      note: 'Ref',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    });

    const outcome = await archiveOrDeleteWallet(outbox, db, bkash.id);
    expect(outcome.action).toBe('archived');
    expect(outcome.promotedDefaultWalletId).toBe(cash.id);
    expect((await db.wallets.get(bkash.id))?.isDefault).toBe(false);
    expect((await db.wallets.get(cash.id))?.isDefault).toBe(true);

    // Archived wallet excluded from selectable list unless explicitly requested for editing.
    const wallets = await db.wallets.toArray();
    expect(getSelectableWallets(wallets).map((w) => w.id)).toEqual([cash.id]);
    expect(
      getSelectableWallets(wallets, { includeWalletIds: [bkash.id] }).map((w) => w.id),
    ).toEqual([cash.id, bkash.id]);

    // Unarchive keeps Cash as default since an active default already exists.
    await unarchiveWallet(outbox, db, bkash.id);
    expect((await db.wallets.get(bkash.id))?.isArchived).toBe(false);
    expect((await db.wallets.get(cash.id))?.isDefault).toBe(true);
  });

  it('reorders wallets and soft-deletes unreferenced wallets', async () => {
    const { db, outbox } = makeHarness('wallet-reorder-delete');
    const w1 = await createWallet(outbox, db, {
      name: 'First',
      icon: 'wallet',
      color: '#10b981',
      isOnBudget: true,
      containerType: 'spending',
      openingBalancePaisa: 0,
      openingEffectiveDate: '2026-12-01',
    });
    const w2 = await createWallet(outbox, db, {
      name: 'Second',
      icon: 'smartphone',
      color: '#e11d48',
      isOnBudget: true,
      containerType: 'spending',
      openingBalancePaisa: 0,
      openingEffectiveDate: '2026-12-01',
    });

    await reorderWallets(outbox, db, [w2.id, w1.id]);
    expect((await db.wallets.get(w2.id))?.sortOrder).toBe(0);
    expect((await db.wallets.get(w1.id))?.sortOrder).toBe(1);

    const res = await archiveOrDeleteWallet(outbox, db, w2.id);
    expect(res.action).toBe('deleted');
    expect((await db.wallets.get(w2.id))?.deletedAt).not.toBeNull();
  });

  it('reconciles wallet balance using exact adjustmentDate asOf parity and excludes adjustments from Income/Expense', async () => {
    const { db, outbox } = makeHarness('wallet-reconcile-parity');
    const cash = await createWallet(outbox, db, {
      name: 'মানিব্যাগ',
      icon: 'wallet',
      color: '#10b981',
      isOnBudget: true,
      containerType: 'spending',
      openingBalancePaisa: 30000, // ৳300
      openingEffectiveDate: '2026-12-01',
    });

    // Future-dated transaction on 2027-01-05 must NOT skew a 2026-12-15 reconciliation!
    await outbox.putSyncedRecord('transactions', {
      id: 'tx-future',
      kind: 'income',
      date: '2027-01-05',
      occurredAt: '2027-01-05T06:00:00.000Z',
      totalAmountPaisa: 50000, // ৳500
      walletId: cash.id,
      targetWalletId: null,
      linkedParentTransactionId: null,
      subCategoryId: 'sub-salary',
      isSplit: false,
      necessity: 'essential',
      tags: [],
      note: 'January income',
      tuitionStudentId: null,
      recurringRuleId: null,
      recurringCycleKey: null,
      sourceDebtEntryId: null,
    });

    // Equal counted amount -> no-op.
    const noOp = await reconcileWalletBalance(outbox, db, {
      walletId: cash.id,
      actualCountedPaisa: 30000,
      adjustmentDate: '2026-12-15',
      occurredAt: FIXED_NOW,
    });
    expect(noOp.adjusted).toBe(false);
    expect(noOp.deltaPaisa).toBe(0);
    expect(noOp.transaction).toBeNull();

    // Actual counted ৳275.50 on 2026-12-15 -> signed delta -৳24.50 (-2450 paisa).
    const down = await reconcileWalletBalance(outbox, db, {
      walletId: cash.id,
      actualCountedPaisa: 27550,
      adjustmentDate: '2026-12-15',
      occurredAt: FIXED_NOW,
      note: 'Wallet count',
    });
    expect(down.adjusted).toBe(true);
    expect(down.deltaPaisa).toBe(-2450);
    expect(down.transaction?.kind).toBe('balance_adjustment');
    expect(down.transaction?.date).toBe('2026-12-15');
    expect(down.transaction?.totalAmountPaisa).toBe(-2450);

    // Next adjustment upward to ৳350 -> +৳74.50 (+7450 paisa).
    const up = await reconcileWalletBalance(outbox, db, {
      walletId: cash.id,
      actualCountedPaisa: 35000,
      adjustmentDate: '2026-12-15',
      occurredAt: FIXED_NOW,
    });
    expect(up.adjusted).toBe(true);
    expect(up.deltaPaisa).toBe(7450);

    const snapshot = emptySnapshot({
      wallets: await db.wallets.toArray(),
      transactions: await db.transactions.toArray(),
    });
    const balDec15 = computeWalletBalances(snapshot, { kind: 'date', localDate: '2026-12-15' });
    expect(balDec15[0]?.balancePaisa).toBe(35000);

    const cashflowDec = computeMonthlyCashflowAndSavings(snapshot, '2026-12');
    expect(cashflowDec.totalIncomePaisa).toBe(0);
    expect(cashflowDec.onBudgetExpensePaisa).toBe(0);
    expect(cashflowDec.onBudgetBalanceAdjustmentsPaisa).toBe(5000); // -2450 + 7450 = +5000
    expect(cashflowDec.closingOnBudgetBalancePaisa).toBe(35000);

    const nw = computeNetWorth(snapshot, { kind: 'date', localDate: '2026-12-15' });
    expect(nw.onBudgetTotalPaisa).toBe(35000);
    expect(nw.baseNetWorthPaisa).toBe(35000);
  });
});

import { describe, expect, it } from 'vitest';
import {
  computeNetWorth,
  computeWalletBalances,
} from '../../src/shared/accounting/ledger-and-balances.ts';
import {
  makeContact,
  makeDebtEntry,
  makeSnapshot,
  makeTx,
  makeWallet,
} from './accounting-fixtures.ts';

describe('Seam 1: computeWalletBalances & computeNetWorth', () => {
  it('derives wallet balances from opening balances and all 5 active transaction kinds', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-cash',
          name: 'মানিব্যাগ',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 30000, // ৳300
          openingEffectiveDate: '2026-01-01',
        }),
        makeWallet({
          id: 'w-bkash',
          name: 'bKash',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 20000, // ৳200
          openingEffectiveDate: '2026-01-01',
        }),
        makeWallet({
          id: 'w-sav',
          name: 'Savings Wallet',
          isOnBudget: false,
          containerType: 'savings',
          openingBalancePaisa: 4700000, // ৳47,000
          openingEffectiveDate: '2026-01-01',
        }),
      ],
      transactions: [
        // ৳50 expense from cash
        makeTx({
          id: 'tx-1',
          kind: 'expense',
          date: '2026-01-05',
          totalAmountPaisa: 5000,
          walletId: 'w-cash',
        }),
        // ৳5,000 income into bKash
        makeTx({
          id: 'tx-2',
          kind: 'income',
          date: '2026-01-10',
          totalAmountPaisa: 500000,
          walletId: 'w-bkash',
        }),
        // ৳3,000 transfer bKash -> Savings
        makeTx({
          id: 'tx-3',
          kind: 'transfer',
          date: '2026-01-12',
          totalAmountPaisa: 300000,
          walletId: 'w-bkash',
          targetWalletId: 'w-sav',
        }),
        // +৳20 cash balance adjustment
        makeTx({
          id: 'tx-4',
          kind: 'balance_adjustment',
          date: '2026-01-15',
          totalAmountPaisa: 2000,
          walletId: 'w-cash',
        }),
        // -৳100 receivable loan outflow from bKash
        makeTx({
          id: 'tx-5',
          kind: 'debt_movement',
          date: '2026-01-18',
          totalAmountPaisa: -10000,
          walletId: 'w-bkash',
          sourceDebtEntryId: 'd-1',
        }),
        // Future Feb expense (excluded from Jan balance)
        makeTx({
          id: 'tx-6',
          kind: 'expense',
          date: '2026-02-01',
          totalAmountPaisa: 99900,
          walletId: 'w-cash',
        }),
        // Soft-deleted expense (excluded everywhere)
        makeTx({
          id: 'tx-7',
          kind: 'expense',
          date: '2026-01-20',
          totalAmountPaisa: 88800,
          walletId: 'w-cash',
          deletedAt: '2026-01-21T00:00:00.000Z',
        }),
      ],
    });

    const janBalances = computeWalletBalances(snapshot, { kind: 'month', monthKey: '2026-01' });
    // Cash: 300 - 50 + 20 = 270 -> 27000
    // bKash: 200 + 5000 - 3000 - 100 = 2100 -> 210000
    // Savings: 47000 + 3000 = 50000 -> 5000000
    expect(janBalances.map((w) => [w.walletId, w.balancePaisa])).toEqual([
      ['w-cash', 27000],
      ['w-bkash', 210000],
      ['w-sav', 5000000],
    ]);

    // Exact date cut-off stops before Jan 15 adjustment
    const midJan = computeWalletBalances(snapshot, { kind: 'date', localDate: '2026-01-12' });
    expect(midJan.map((w) => [w.walletId, w.balancePaisa])).toEqual([
      ['w-cash', 25000],
      ['w-bkash', 220000],
      ['w-sav', 5000000],
    ]);
  });

  it('handles mid-timeline wallet introduction, excludes soft-deleted wallets, and retains archived wallets', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-old',
          name: 'Old Cash',
          isArchived: true,
          openingBalancePaisa: 10000,
          openingEffectiveDate: '2026-01-01',
        }),
        makeWallet({
          id: 'w-mid',
          name: 'DPS',
          isOnBudget: false,
          containerType: 'investment',
          openingBalancePaisa: 150000,
          openingEffectiveDate: '2026-03-10',
        }),
        makeWallet({
          id: 'w-deleted',
          name: 'Ghost',
          openingBalancePaisa: 999900,
          openingEffectiveDate: '2026-01-01',
          deletedAt: '2026-02-01T00:00:00.000Z',
        }),
      ],
    });

    const feb = computeWalletBalances(snapshot, { kind: 'month', monthKey: '2026-02' });
    expect(feb.map((w) => [w.walletId, w.balancePaisa])).toEqual([
      ['w-old', 10000],
      ['w-mid', 0],
    ]);

    // Month-end March includes mid-month opening balance; date before March 10 excludes it
    const marDateBefore = computeWalletBalances(snapshot, {
      kind: 'date',
      localDate: '2026-03-09',
    });
    expect(marDateBefore.find((w) => w.walletId === 'w-mid')?.balancePaisa).toBe(0);

    const mar = computeWalletBalances(snapshot, { kind: 'month', monthKey: '2026-03' });
    expect(mar.find((w) => w.walletId === 'w-mid')?.balancePaisa).toBe(150000);
  });

  it('separates On-Budget, Liquid Savings, Investments, and computes NetWorthWithDebt (+ Receivables - Payables)', () => {
    const snapshot = makeSnapshot({
      wallets: [
        makeWallet({
          id: 'w-cash',
          name: 'মানিব্যাগ',
          isOnBudget: true,
          containerType: 'spending',
          openingBalancePaisa: 50000, // ৳500
        }),
        makeWallet({
          id: 'w-sav',
          name: 'Liquid Savings',
          isOnBudget: false,
          containerType: 'savings',
          openingBalancePaisa: 4700000, // ৳47,000
        }),
        makeWallet({
          id: 'w-inv',
          name: 'Mutual Funds',
          isOnBudget: false,
          containerType: 'investment',
          openingBalancePaisa: 2000000, // ৳20,000
        }),
      ],
      contacts: [
        makeContact({ id: 'c-rahim', name: 'Rahim', direction: 'receivable' }),
        makeContact({ id: 'c-karim', name: 'Karim', direction: 'payable' }),
        makeContact({
          id: 'c-del',
          name: 'Deleted',
          direction: 'receivable',
          deletedAt: '2026-01-05T00:00:00.000Z',
        }),
      ],
      debtEntries: [
        makeDebtEntry({
          id: 'd-1',
          contactId: 'c-rahim',
          eventType: 'old_existing_due',
          amountPaisa: 500000, // ৳5,000 owed to user
          date: '2026-01-01',
        }),
        makeDebtEntry({
          id: 'd-2',
          contactId: 'c-rahim',
          eventType: 'repayment',
          amountPaisa: 300000, // ৳3,000 repaid
          date: '2026-01-15',
          walletId: 'w-sav',
        }),
        makeDebtEntry({
          id: 'd-3',
          contactId: 'c-karim',
          eventType: 'old_existing_due',
          amountPaisa: 120000, // ৳1,200 user owes
          date: '2026-01-02',
        }),
        makeDebtEntry({
          id: 'd-4',
          contactId: 'c-karim',
          eventType: 'repayment',
          amountPaisa: 20000, // ৳200 repaid
          date: '2026-01-20',
          walletId: 'w-cash',
        }),
        // Soft-deleted debt entry excluded
        makeDebtEntry({
          id: 'd-5',
          contactId: 'c-rahim',
          eventType: 'new_with_wallet',
          amountPaisa: 90000,
          date: '2026-01-10',
          walletId: 'w-cash',
          deletedAt: '2026-01-11T00:00:00.000Z',
        }),
        // Entry under soft-deleted contact excluded
        makeDebtEntry({
          id: 'd-6',
          contactId: 'c-del',
          eventType: 'old_existing_due',
          amountPaisa: 400000,
          date: '2026-01-01',
        }),
      ],
    });

    const netWorth = computeNetWorth(snapshot, { kind: 'month', monthKey: '2026-01' });

    expect(netWorth.onBudgetTotalPaisa).toBe(50000);
    expect(netWorth.liquidSavingsBalancePaisa).toBe(4700000);
    expect(netWorth.investmentsBalancePaisa).toBe(2000000);
    expect(netWorth.offBudgetTotalPaisa).toBe(6700000);
    expect(netWorth.totalWealthSavingsPaisa).toBe(6700000);
    expect(netWorth.baseNetWorthPaisa).toBe(6750000);
    // Receivables: 5000 - 3000 = 2000; Payables: 1200 - 200 = 1000
    expect(netWorth.totalReceivablesOutstandingPaisa).toBe(200000);
    expect(netWorth.totalPayablesOutstandingPaisa).toBe(100000);
    // NetWorthWithDebt: 67500 + 2000 - 1000 = 68500 -> 6850000
    expect(netWorth.netWorthWithDebtPaisa).toBe(6850000);
  });
});

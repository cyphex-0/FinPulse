import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db/index.ts';
import {
  archiveSavingsGoal,
  buildSavingsCenterViewModel,
  computeProjectedSinkingAllocation,
  createSavingsGoal,
  formatRunwayMonths,
  reorderSavingsGoals,
  softDeleteSavingsGoal,
  unarchiveSavingsGoal,
  updateSavingsGoal,
  updateShowAllTimeSavingsOnHome,
} from '../../src/client/features/savings/savings-service.ts';
import { createSyncOutbox, type SyncOutbox } from '../../src/client/sync/outbox.ts';
import {
  makeCategory,
  makeContact,
  makeDebtEntry,
  makeMonthlyGoal,
  makeSavingsGoal,
  makeSnapshot,
  makeTx,
  makeWallet,
} from './accounting-fixtures.ts';

describe('Savings Center view model & Sinking Funds CRUD', () => {
  let db: FinPulseDatabase;
  let outbox: SyncOutbox;

  beforeEach(() => {
    db = createFinPulseDb(`p9-savings-${crypto.randomUUID()}`, {
      indexedDB: new IDBFactory(),
      IDBKeyRange,
    });
    outbox = createSyncOutbox(db, {
      getDeviceId: () => Promise.resolve('dev-test'),
      now: () => new Date('2026-12-15T06:00:00.000Z'),
    });
  });

  afterEach(async () => {
    await db.delete();
  });

  it('computes Wealth Header, Liquid vs Investment flow sub-lines, TotalWealthSavings parity & internal Savings<->Investment neutrality', () => {
    const cash = makeWallet({
      id: 'w-cash',
      name: 'মানিব্যাগ',
      isOnBudget: true,
      openingBalancePaisa: 1000000,
      openingEffectiveDate: '2026-11-01',
    });
    const liquid = makeWallet({
      id: 'w-liq',
      name: 'Emergency Cash',
      isOnBudget: false,
      containerType: 'savings',
      openingBalancePaisa: 3000000, // ৳30,000
      openingEffectiveDate: '2026-11-01',
    });
    const inv = makeWallet({
      id: 'w-inv',
      name: 'Mutual Fund',
      isOnBudget: false,
      containerType: 'investment',
      openingBalancePaisa: 2000000, // ৳20,000
      openingEffectiveDate: '2026-11-01',
    });
    const rahim = makeContact({ id: 'c-1', name: 'Rahim', direction: 'receivable' });
    const baseSnapshot = makeSnapshot({
      wallets: [cash, liquid, inv],
      categories: [
        makeCategory({ id: 'p-i', name: 'Income', role: 'income' }),
        makeCategory({ id: 's-i', name: 'Salary', parentId: 'p-i', role: 'income' }),
        makeCategory({ id: 'p-e', name: 'Exp', role: 'expense' }),
        makeCategory({ id: 's-f', name: 'Fees', parentId: 'p-e', role: 'expense' }),
      ],
      contacts: [rahim],
      transactions: [
        makeTx({
          id: 'tx-inc',
          kind: 'income',
          date: '2026-12-01',
          totalAmountPaisa: 1000000, // ৳10,000
          walletId: 'w-cash',
          subCategoryId: 's-i',
        }),
        makeTx({
          id: 'tx-to-liq',
          kind: 'transfer',
          date: '2026-12-02',
          totalAmountPaisa: 300000, // ৳3,000 -> Liquid
          walletId: 'w-cash',
          targetWalletId: 'w-liq',
        }),
        makeTx({
          id: 'tx-to-inv',
          kind: 'transfer',
          date: '2026-12-03',
          totalAmountPaisa: 200000, // ৳2,000 -> Investment
          walletId: 'w-cash',
          targetWalletId: 'w-inv',
        }),
        makeTx({
          id: 'tx-from-liq',
          kind: 'transfer',
          date: '2026-12-04',
          totalAmountPaisa: 100000, // ৳1,000 withdrawn from Liquid
          walletId: 'w-liq',
          targetWalletId: 'w-cash',
        }),
        // Internal Liquid -> Investment move (neutral to NetSavings & TotalWealth!)
        makeTx({
          id: 'tx-internal',
          kind: 'transfer',
          date: '2026-12-05',
          totalAmountPaisa: 500000, // ৳5,000
          walletId: 'w-liq',
          targetWalletId: 'w-inv',
        }),
        // Direct loan repayment straight into Liquid Savings (PRD L157)
        makeTx({
          id: 'tx-repay-off',
          kind: 'debt_movement',
          date: '2026-12-06',
          totalAmountPaisa: 150000, // ৳1,500
          walletId: 'w-liq',
          sourceDebtEntryId: 'd-repay',
        }),
      ],
      debtEntries: [
        makeDebtEntry({
          id: 'd-old',
          contactId: 'c-1',
          eventType: 'old_existing_due',
          amountPaisa: 150000,
          date: '2026-11-01',
        }),
        makeDebtEntry({
          id: 'd-repay',
          contactId: 'c-1',
          eventType: 'repayment',
          amountPaisa: 150000,
          date: '2026-12-06',
          walletId: 'w-liq',
          linkedTransactionId: 'tx-repay-off',
        }),
      ],
      monthlyGoals: [
        makeMonthlyGoal({ id: 'mg-12', monthKey: '2026-12', savingsTargetPaisa: 500000 }),
      ],
    });

    // L157 OFF (default)
    const vmOff = buildSavingsCenterViewModel(
      { ...baseSnapshot, preferences: { includeDirectRepaymentsInMonthlySavings: false } },
      '2026-12',
      '2026-12-15',
    );
    expect(vmOff.wealth.liquidSavingsBalancePaisa).toBe(2850000); // 30000 + 3000 - 1000 - 5000 + 1500
    expect(vmOff.wealth.investmentsBalancePaisa).toBe(2700000); // 20000 + 2000 + 5000
    expect(vmOff.wealth.totalWealthSavingsPaisa).toBe(5550000);
    expect(vmOff.conservation.reconciliationDriftPaisa).toBe(0);

    expect(vmOff.transparency.savings.savedIntoLiquidSavingsPaisa).toBe(300000);
    expect(vmOff.transparency.savings.savedIntoInvestmentsPaisa).toBe(200000);
    expect(vmOff.transparency.savings.savedThisMonthPaisa).toBe(500000);
    expect(vmOff.transparency.savings.withdrawnFromLiquidSavingsPaisa).toBe(100000);
    expect(vmOff.transparency.savings.withdrawnFromInvestmentsPaisa).toBe(0);
    expect(vmOff.transparency.savings.withdrawnThisMonthPaisa).toBe(100000);
    expect(vmOff.transparency.savings.netSavingsPaisa).toBe(400000);
    expect(vmOff.transparency.savings.internalWealthTransfersPaisa).toBe(500000);
    expect(vmOff.transparency.savings.excludedDirectRepaymentsToOffBudgetPaisa).toBe(150000);
    expect(vmOff.transparency.savings.savingsRatePercent).toBe(40);
    expect(vmOff.savingsLedgerDesc.map((r) => r.monthKey)).toEqual(['2026-12', '2026-11']);

    // L157 ON
    const vmOn = buildSavingsCenterViewModel(
      { ...baseSnapshot, preferences: { includeDirectRepaymentsInMonthlySavings: true } },
      '2026-12',
      '2026-12-15',
    );
    expect(vmOn.transparency.savings.savedIntoLiquidSavingsPaisa).toBe(450000); // 3000 + 1500
    expect(vmOn.transparency.savings.netSavingsPaisa).toBe(550000);
    expect(vmOn.transparency.savings.savingsRatePercent).toBe(55);
    expect(vmOn.wealth.totalWealthSavingsPaisa).toBe(5550000);
    expect(vmOn.conservation.reconciliationDriftPaisa).toBe(0);
  });

  it('computes Emergency Fund Runway for 0, 1, 2, and 3+ completed months strictly vs Liquid Savings', () => {
    const cash = makeWallet({
      id: 'w-cash',
      name: 'Cash',
      isOnBudget: true,
      openingBalancePaisa: 1000000,
      openingEffectiveDate: '2026-08-01',
    });
    const liquid = makeWallet({
      id: 'w-liq',
      name: 'Liquid',
      isOnBudget: false,
      containerType: 'savings',
      openingBalancePaisa: 600000, // ৳6,000
      openingEffectiveDate: '2026-08-01',
    });
    const inv = makeWallet({
      id: 'w-inv',
      name: 'DPS',
      isOnBudget: false,
      containerType: 'investment',
      openingBalancePaisa: 600000, // ৳6,000
      openingEffectiveDate: '2026-08-01',
    });
    const cats = [
      makeCategory({ id: 'p-e', name: 'Exp', role: 'expense' }),
      makeCategory({ id: 's-e', name: 'Food', parentId: 'p-e', role: 'expense' }),
    ];

    // 0 completed months
    const r0 = buildSavingsCenterViewModel(
      makeSnapshot({ wallets: [cash, liquid, inv], categories: cats }),
      '2026-12',
      '2026-12-15',
    ).runway;
    expect(r0.runwayMonths).toBeNull();
    expect(r0.sampleMonths).toEqual([]);
    expect(formatRunwayMonths(r0.runwayMonths)).toBe('—');

    // 1 completed month (Nov: ৳2,000 essential -> 6000/2000 = 3 mo)
    const tx1 = makeTx({
      id: 't-nov',
      kind: 'expense',
      date: '2026-11-10',
      totalAmountPaisa: 200000,
      walletId: 'w-cash',
      subCategoryId: 's-e',
      necessity: 'essential',
    });
    const r1 = buildSavingsCenterViewModel(
      makeSnapshot({ wallets: [cash, liquid, inv], categories: cats, transactions: [tx1] }),
      '2026-12',
      '2026-12-15',
    ).runway;
    expect(r1.sampleMonths).toEqual(['2026-11']);
    expect(r1.runwayMonths).toBe(3);
    expect(r1.totalWealthRunwayMonths).toBe(6);
    expect(formatRunwayMonths(r1.runwayMonths)).toBe('3 mo');

    // 2 completed months (Oct: ৳1,000, Nov: ৳2,000 -> avg ৳1,500 -> 6000/1500 = 4 mo)
    const tx2 = makeTx({
      id: 't-oct',
      kind: 'expense',
      date: '2026-10-10',
      totalAmountPaisa: 100000,
      walletId: 'w-cash',
      subCategoryId: 's-e',
      necessity: 'essential',
    });
    const r2 = buildSavingsCenterViewModel(
      makeSnapshot({ wallets: [cash, liquid, inv], categories: cats, transactions: [tx2, tx1] }),
      '2026-12',
      '2026-12-15',
    ).runway;
    expect(r2.sampleMonths).toEqual(['2026-10', '2026-11']);
    expect(r2.runwayMonths).toBe(4);

    // 4 completed months (Aug: ৳9,000 ignored because only last 3 kept: Sep ৳3,000, Oct ৳1,000, Nov ৳2,000 -> avg ৳2,000 -> 3 mo)
    const txAug = makeTx({
      id: 't-aug',
      kind: 'expense',
      date: '2026-08-10',
      totalAmountPaisa: 900000,
      walletId: 'w-cash',
      subCategoryId: 's-e',
      necessity: 'essential',
    });
    const txSep = makeTx({
      id: 't-sep',
      kind: 'expense',
      date: '2026-09-10',
      totalAmountPaisa: 300000,
      walletId: 'w-cash',
      subCategoryId: 's-e',
      necessity: 'essential',
    });
    const r3Plus = buildSavingsCenterViewModel(
      makeSnapshot({
        wallets: [cash, liquid, inv],
        categories: cats,
        transactions: [txAug, txSep, tx2, tx1],
      }),
      '2026-12',
      '2026-12-15',
    ).runway;
    expect(r3Plus.sampleMonths).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(r3Plus.avgMonthlyEssentialExpensePaisa).toBe(200000);
    expect(r3Plus.runwayMonths).toBe(3);
  });

  it('prevents double-counting in projected Unallocated Savings when editing active vs archived Sinking Funds', () => {
    // Liquid = ৳10,000, currentTotalAllocated = ৳8,000 (Goal A = ৳5,000, Goal B = ৳3,000)
    const createProj = computeProjectedSinkingAllocation(1000000, 800000, null, 300000);
    expect(createProj.projectedTotalAllocatedPaisa).toBe(1100000);
    expect(createProj.projectedUnallocatedSavingsPaisa).toBe(-100000);
    expect(createProj.isOverAllocated).toBe(true);
    expect(createProj.overAllocatedAmountPaisa).toBe(100000);

    // Editing active Goal A from ৳5,000 -> ৳6,000 => projected total = ৳9,000 (NOT ৳14,000!)
    const editActive = computeProjectedSinkingAllocation(
      1000000,
      800000,
      { allocatedAmountPaisa: 500000, isArchived: false },
      600000,
    );
    expect(editActive.projectedTotalAllocatedPaisa).toBe(900000);
    expect(editActive.projectedUnallocatedSavingsPaisa).toBe(100000);
    expect(editActive.isOverAllocated).toBe(false);

    // Editing archived Goal C leaves active totalAllocated unchanged at ৳8,000
    const editArchived = computeProjectedSinkingAllocation(
      1000000,
      800000,
      { allocatedAmountPaisa: 400000, isArchived: true },
      700000,
    );
    expect(editArchived.projectedTotalAllocatedPaisa).toBe(800000);
    expect(editArchived.projectedUnallocatedSavingsPaisa).toBe(200000);
    expect(editArchived.isOverAllocated).toBe(false);
  });

  it('supports Sinking Funds CRUD, allows non-blocking over-allocation strictly vs LiquidSavingsBalance, and persists showAllTimeSavingsOnHome', async () => {
    const emergency = await createSavingsGoal(outbox, db, {
      name: 'জরুরি তহবিল',
      targetAmountPaisa: 5000000, // ৳50,000
      allocatedAmountPaisa: 3000000, // ৳30,000
      targetDate: '2027-02-28',
    });
    const laptop = await createSavingsGoal(outbox, db, {
      name: 'Laptop Fund',
      targetAmountPaisa: 4000000, // ৳40,000
      allocatedAmountPaisa: 2500000, // ৳25,000 (total ৳55,000 > Liquid ৳40,000!)
      targetDate: '2027-02-28',
    });

    const goals = await db.savingsGoals.toArray();
    const liquid = makeWallet({
      id: 'w-liq',
      name: 'Savings',
      isOnBudget: false,
      containerType: 'savings',
      openingBalancePaisa: 4000000, // ৳40,000 Liquid
      openingEffectiveDate: '2026-12-01',
    });
    const inv = makeWallet({
      id: 'w-inv',
      name: 'DPS',
      isOnBudget: false,
      containerType: 'investment',
      openingBalancePaisa: 9000000, // ৳90,000 Investment (must NOT count toward Sinking Funds!)
      openingEffectiveDate: '2026-12-01',
    });

    const vm = buildSavingsCenterViewModel(
      makeSnapshot({ wallets: [liquid, inv], savingsGoals: goals }),
      '2026-12',
      '2026-12-15',
    );
    expect(vm.sinkingFunds.totalAllocatedPaisa).toBe(5500000);
    expect(vm.sinkingFunds.unallocatedSavingsPaisa).toBe(-1500000); // 40k - 55k = -15k
    expect(vm.sinkingFunds.isOverAllocated).toBe(true);
    expect(vm.sinkingFunds.overAllocatedAmountPaisa).toBe(1500000);

    // Remaining months Dec 2026 -> Feb 2027 inclusive = 3; ceil(20000 / 3) = 6666.67 (666667 paisa)
    const emItem = vm.sinkingFunds.goals.find((g) => g.goalId === emergency.id);
    expect(emItem?.remainingMonths).toBe(3);
    expect(emItem?.monthlyRequiredPaisa).toBe(666667);

    // Update, reorder, archive, unarchive, soft-delete
    await updateSavingsGoal(outbox, db, {
      id: laptop.id,
      name: 'Laptop Fund Pro',
      targetAmountPaisa: 4500000,
      allocatedAmountPaisa: 1000000,
      targetDate: null,
      icon: 'sparkles',
      color: '#0284c7',
    });
    await reorderSavingsGoals(outbox, db, [laptop.id, emergency.id]);
    const reordered = (await db.savingsGoals.toArray()).sort((a, b) => a.sortOrder - b.sortOrder);
    expect(reordered.map((g) => g.id)).toEqual([laptop.id, emergency.id]);

    await archiveSavingsGoal(outbox, db, laptop.id);
    const afterArch = await db.savingsGoals.get(laptop.id);
    expect(afterArch?.isArchived).toBe(true);
    await unarchiveSavingsGoal(outbox, db, laptop.id);
    const afterUnarch = await db.savingsGoals.get(laptop.id);
    expect(afterUnarch?.isArchived).toBe(false);

    await softDeleteSavingsGoal(outbox, db, laptop.id);
    const afterDel = await db.savingsGoals.get(laptop.id);
    expect(afterDel?.deletedAt).not.toBeNull();

    // Settings toggle persistence
    const prefs = await updateShowAllTimeSavingsOnHome(outbox, db, true);
    expect(prefs.showAllTimeSavingsOnHome).toBe(true);
    const storedPrefs = await db.appPreferences.get('default');
    expect(storedPrefs?.showAllTimeSavingsOnHome).toBe(true);
  });

  it('makeSavingsGoal fixture sanity check', () => {
    const g = makeSavingsGoal({
      id: 'g-1',
      name: 'Trip',
      targetAmountPaisa: 100000,
      allocatedAmountPaisa: 50000,
    });
    expect(g.targetAmountPaisa).toBe(100000);
  });
});

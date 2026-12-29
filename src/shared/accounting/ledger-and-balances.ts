import { compareMonthKeys, enumerateMonths, type LocalDate, type MonthKey } from '../calendar';
import { addPaisa, assertSafePaisa, subPaisa, sumPaisa, type Paisa } from '../money';
import type { Transaction, Wallet } from '../schema';
import {
  monthOf,
  normalizeSnapshot,
  percentRatio,
  resolveAsOfDate,
  type NormalizedSnapshot,
} from './normalize';
import type {
  AccountingSnapshot,
  BalanceAsOf,
  ContactDebtBalance,
  MonthlyCashflowAndSavings,
  NetWorthSummary,
  SavingsLedgerRow,
  WalletBalance,
} from './types';

type WealthContainerType = 'savings' | 'investment';

interface ContainerPair {
  savings: Paisa;
  investment: Paisa;
}

function makeContainerPair(): ContainerPair {
  return { savings: 0, investment: 0 };
}

function addToContainer(pair: ContainerPair, container: WealthContainerType, delta: Paisa): void {
  pair[container] = addPaisa(pair[container], delta);
}

function getWealthContainerType(wallet: Wallet): WealthContainerType | null {
  if (wallet.isOnBudget) {
    return null;
  }
  if (wallet.containerType === 'savings' || wallet.containerType === 'investment') {
    return wallet.containerType;
  }
  return null;
}

function isTransferWithActiveEndpoints(norm: NormalizedSnapshot, tx: Transaction): boolean {
  if (tx.targetWalletId === null) {
    return false;
  }
  return norm.walletsById.has(tx.walletId) && norm.walletsById.has(tx.targetWalletId);
}

function computeWalletBalancesFromNormalized(
  norm: NormalizedSnapshot,
  asOfDate: LocalDate,
): WalletBalance[] {
  const deltas = new Map<string, Paisa>();
  for (const wallet of norm.wallets) {
    const initial =
      wallet.openingEffectiveDate <= asOfDate
        ? assertSafePaisa(wallet.openingBalancePaisa, `wallet(${wallet.id}).openingBalancePaisa`)
        : 0;
    deltas.set(wallet.id, initial);
  }

  const applyDelta = (walletId: string, delta: Paisa) => {
    const current = deltas.get(walletId);
    if (current === undefined) {
      return;
    }
    deltas.set(walletId, addPaisa(current, delta));
  };

  for (const tx of norm.transactions) {
    if (tx.date > asOfDate) {
      continue;
    }
    switch (tx.kind) {
      case 'expense':
        applyDelta(tx.walletId, -tx.totalAmountPaisa);
        break;
      case 'income':
        applyDelta(tx.walletId, tx.totalAmountPaisa);
        break;
      case 'transfer':
        // Skip transfers if either endpoint wallet is soft-deleted so wallet sums match Formula 1.
        if (!isTransferWithActiveEndpoints(norm, tx) || tx.targetWalletId === null) {
          break;
        }
        applyDelta(tx.walletId, -tx.totalAmountPaisa);
        applyDelta(tx.targetWalletId, tx.totalAmountPaisa);
        break;
      case 'balance_adjustment':
      case 'debt_movement':
        applyDelta(tx.walletId, tx.totalAmountPaisa);
        break;
    }
  }

  return norm.wallets.map((wallet) => ({
    walletId: wallet.id,
    name: wallet.name,
    isOnBudget: wallet.isOnBudget,
    containerType: wallet.containerType,
    isArchived: wallet.isArchived,
    openingBalancePaisa: wallet.openingBalancePaisa,
    openingEffectiveDate: wallet.openingEffectiveDate,
    balancePaisa: deltas.get(wallet.id) ?? 0,
  }));
}

function computeContactBalancesFromNormalized(
  norm: NormalizedSnapshot,
  asOfDate: LocalDate,
): ContactDebtBalance[] {
  const outstandingByContact = new Map<string, Paisa>();
  for (const contact of norm.contacts) {
    outstandingByContact.set(contact.id, 0);
  }

  for (const entry of norm.debtEntries) {
    if (entry.date > asOfDate) {
      continue;
    }
    const current = outstandingByContact.get(entry.contactId);
    if (current === undefined) {
      continue;
    }
    const delta = entry.eventType === 'repayment' ? -entry.amountPaisa : entry.amountPaisa;
    outstandingByContact.set(entry.contactId, addPaisa(current, delta));
  }

  return norm.contacts.map((contact) => {
    const outstandingPaisa = outstandingByContact.get(contact.id) ?? 0;
    return {
      contactId: contact.id,
      name: contact.name,
      direction: contact.direction,
      isArchived: contact.isArchived,
      dueDate: contact.dueDate,
      outstandingPaisa,
      isSettled: outstandingPaisa === 0,
    };
  });
}

export function createZeroMonthlyCashflow(monthKey: MonthKey): MonthlyCashflowAndSavings {
  return {
    monthKey,
    openingRolloverPaisa: 0,
    introducedOpeningBalancePaisa: 0,
    onBudgetIncomePaisa: 0,
    offBudgetIncomePaisa: 0,
    totalIncomePaisa: 0,
    onBudgetExpensePaisa: 0,
    netTransfersToOffBudgetPaisa: 0,
    netLendingOutflowPaisa: 0,
    lendingBreakdown: {
      receivableLoansGivenPaisa: 0,
      receivableRepaymentsReceivedPaisa: 0,
      payableBorrowingsReceivedPaisa: 0,
      payableRepaymentsPaidPaisa: 0,
      unlinkedDebtMovementOutflowPaisa: 0,
    },
    onBudgetBalanceAdjustmentsPaisa: 0,
    closingOnBudgetBalancePaisa: 0,
    liquidSavingsBalancePaisa: 0,
    investmentsBalancePaisa: 0,
    totalWealthSavingsPaisa: 0,
    savings: {
      transfersToLiquidSavingsPaisa: 0,
      transfersToInvestmentsPaisa: 0,
      offBudgetIncomeToLiquidSavingsPaisa: 0,
      offBudgetIncomeToInvestmentsPaisa: 0,
      includedDirectRepaymentsToLiquidSavingsPaisa: 0,
      includedDirectRepaymentsToInvestmentsPaisa: 0,
      savedIntoLiquidSavingsPaisa: 0,
      savedIntoInvestmentsPaisa: 0,
      savedThisMonthPaisa: 0,
      transfersFromLiquidSavingsPaisa: 0,
      transfersFromInvestmentsPaisa: 0,
      payableRepaymentsFromLiquidSavingsPaisa: 0,
      payableRepaymentsFromInvestmentsPaisa: 0,
      offBudgetChargesFromLiquidSavingsPaisa: 0,
      offBudgetChargesFromInvestmentsPaisa: 0,
      withdrawnFromLiquidSavingsPaisa: 0,
      withdrawnFromInvestmentsPaisa: 0,
      withdrawnThisMonthPaisa: 0,
      netSavingsPaisa: 0,
      savingsRatePercent: 0,
      excludedDirectRepaymentsToOffBudgetPaisa: 0,
      internalWealthTransfersPaisa: 0,
      liquidSavingsAdjustmentsPaisa: 0,
      investmentsAdjustmentsPaisa: 0,
      offBudgetBalanceAdjustmentsPaisa: 0,
      otherOffBudgetDebtDeltaPaisa: 0,
    },
    conservation: {
      openingTotalWealthPaisa: 0,
      cumulativeNetSavingsPaisa: 0,
      cumulativeExcludedDirectRepaymentsPaisa: 0,
      cumulativeOffBudgetBalanceAdjustmentsPaisa: 0,
      cumulativeOtherOffBudgetDebtDeltaPaisa: 0,
      expectedTotalWealthSavingsPaisa: 0,
      actualTotalWealthSavingsPaisa: 0,
      reconciliationDriftPaisa: 0,
    },
  };
}

interface MonthAccumulators {
  onBudgetIncomePaisa: Paisa;
  offBudgetIncomePaisa: Paisa;
  onBudgetExpensePaisa: Paisa;
  netTransfersToOffBudgetPaisa: Paisa;
  onBudgetBalanceAdjustmentsPaisa: Paisa;
  receivableLoansGivenPaisa: Paisa;
  receivableRepaymentsReceivedPaisa: Paisa;
  payableBorrowingsReceivedPaisa: Paisa;
  payableRepaymentsPaidPaisa: Paisa;
  unlinkedDebtMovementOutflowPaisa: Paisa;
  transfersTo: ContainerPair;
  offBudgetIncomeTo: ContainerPair;
  includedDirectRepaymentsTo: ContainerPair;
  transfersFrom: ContainerPair;
  payableRepaymentsFrom: ContainerPair;
  offBudgetChargesFrom: ContainerPair;
  adjustments: ContainerPair;
  excludedDirectRepaymentsToOffBudgetPaisa: Paisa;
  internalWealthTransfersPaisa: Paisa;
  otherOffBudgetDebtDeltaPaisa: Paisa;
}

function createMonthAccumulators(): MonthAccumulators {
  return {
    onBudgetIncomePaisa: 0,
    offBudgetIncomePaisa: 0,
    onBudgetExpensePaisa: 0,
    netTransfersToOffBudgetPaisa: 0,
    onBudgetBalanceAdjustmentsPaisa: 0,
    receivableLoansGivenPaisa: 0,
    receivableRepaymentsReceivedPaisa: 0,
    payableBorrowingsReceivedPaisa: 0,
    payableRepaymentsPaidPaisa: 0,
    unlinkedDebtMovementOutflowPaisa: 0,
    transfersTo: makeContainerPair(),
    offBudgetIncomeTo: makeContainerPair(),
    includedDirectRepaymentsTo: makeContainerPair(),
    transfersFrom: makeContainerPair(),
    payableRepaymentsFrom: makeContainerPair(),
    offBudgetChargesFrom: makeContainerPair(),
    adjustments: makeContainerPair(),
    excludedDirectRepaymentsToOffBudgetPaisa: 0,
    internalWealthTransfersPaisa: 0,
    otherOffBudgetDebtDeltaPaisa: 0,
  };
}

function applyTransferToMonth(
  acc: MonthAccumulators,
  runningWealth: ContainerPair,
  sourceWallet: Wallet,
  targetWallet: Wallet,
  amount: Paisa,
): void {
  const sourceContainer = getWealthContainerType(sourceWallet);
  const targetContainer = getWealthContainerType(targetWallet);

  if (sourceWallet.isOnBudget && !targetWallet.isOnBudget) {
    acc.netTransfersToOffBudgetPaisa = addPaisa(acc.netTransfersToOffBudgetPaisa, amount);
    if (targetContainer !== null) {
      addToContainer(acc.transfersTo, targetContainer, amount);
      addToContainer(runningWealth, targetContainer, amount);
    }
    return;
  }

  if (!sourceWallet.isOnBudget && targetWallet.isOnBudget) {
    acc.netTransfersToOffBudgetPaisa = subPaisa(acc.netTransfersToOffBudgetPaisa, amount);
    if (sourceContainer !== null) {
      addToContainer(acc.transfersFrom, sourceContainer, amount);
      addToContainer(runningWealth, sourceContainer, -amount);
    }
    return;
  }

  if (!sourceWallet.isOnBudget && !targetWallet.isOnBudget) {
    if (sourceContainer !== null && targetContainer !== null) {
      addToContainer(runningWealth, sourceContainer, -amount);
      addToContainer(runningWealth, targetContainer, amount);
      acc.internalWealthTransfersPaisa = addPaisa(acc.internalWealthTransfersPaisa, amount);
    } else if (sourceContainer === null && targetContainer !== null) {
      // Off-Budget non-wealth ('spending') -> wealth container counts as saving for zero drift.
      addToContainer(acc.transfersTo, targetContainer, amount);
      addToContainer(runningWealth, targetContainer, amount);
    } else if (sourceContainer !== null && targetContainer === null) {
      // Wealth container -> Off-Budget non-wealth ('spending') counts as withdrawal for zero drift.
      addToContainer(acc.transfersFrom, sourceContainer, amount);
      addToContainer(runningWealth, sourceContainer, -amount);
    }
  }
}

function applyDebtMovementToMonth(
  norm: NormalizedSnapshot,
  acc: MonthAccumulators,
  runningWealth: ContainerPair,
  sourceWallet: Wallet,
  tx: Transaction,
): void {
  const debtEntry =
    tx.sourceDebtEntryId !== null ? norm.debtEntriesById.get(tx.sourceDebtEntryId) : undefined;
  const contact = debtEntry ? norm.contactsById.get(debtEntry.contactId) : undefined;

  if (sourceWallet.isOnBudget) {
    if (debtEntry && contact) {
      if (contact.direction === 'receivable' && debtEntry.eventType === 'new_with_wallet') {
        acc.receivableLoansGivenPaisa = addPaisa(
          acc.receivableLoansGivenPaisa,
          -tx.totalAmountPaisa,
        );
        return;
      }
      if (contact.direction === 'receivable' && debtEntry.eventType === 'repayment') {
        acc.receivableRepaymentsReceivedPaisa = addPaisa(
          acc.receivableRepaymentsReceivedPaisa,
          tx.totalAmountPaisa,
        );
        return;
      }
      if (contact.direction === 'payable' && debtEntry.eventType === 'new_with_wallet') {
        acc.payableBorrowingsReceivedPaisa = addPaisa(
          acc.payableBorrowingsReceivedPaisa,
          tx.totalAmountPaisa,
        );
        return;
      }
      if (contact.direction === 'payable' && debtEntry.eventType === 'repayment') {
        acc.payableRepaymentsPaidPaisa = addPaisa(
          acc.payableRepaymentsPaidPaisa,
          -tx.totalAmountPaisa,
        );
        return;
      }
    }
    acc.unlinkedDebtMovementOutflowPaisa = addPaisa(
      acc.unlinkedDebtMovementOutflowPaisa,
      -tx.totalAmountPaisa,
    );
    return;
  }

  const container = getWealthContainerType(sourceWallet);
  if (container === null) {
    return;
  }
  addToContainer(runningWealth, container, tx.totalAmountPaisa);

  if (
    debtEntry &&
    contact &&
    contact.direction === 'receivable' &&
    debtEntry.eventType === 'repayment' &&
    tx.totalAmountPaisa > 0
  ) {
    const countsTowardMonthly =
      debtEntry.countsTowardMonthlySavings ??
      norm.preferences.includeDirectRepaymentsInMonthlySavings;
    if (countsTowardMonthly) {
      addToContainer(acc.includedDirectRepaymentsTo, container, tx.totalAmountPaisa);
    } else {
      acc.excludedDirectRepaymentsToOffBudgetPaisa = addPaisa(
        acc.excludedDirectRepaymentsToOffBudgetPaisa,
        tx.totalAmountPaisa,
      );
    }
    return;
  }

  if (
    debtEntry &&
    contact &&
    contact.direction === 'payable' &&
    debtEntry.eventType === 'repayment' &&
    tx.totalAmountPaisa < 0
  ) {
    addToContainer(acc.payableRepaymentsFrom, container, -tx.totalAmountPaisa);
    return;
  }

  acc.otherOffBudgetDebtDeltaPaisa = addPaisa(
    acc.otherOffBudgetDebtDeltaPaisa,
    tx.totalAmountPaisa,
  );
}

/**
 * Computes monthly cashflow & savings timeline from `M_0` through `endMonthKey`
 * in a single chronological pass (reused by Limits, Streaks, and Multi-Month Trends).
 */
export function buildMonthlyTimeline(
  norm: NormalizedSnapshot,
  endMonthKey: MonthKey,
): MonthlyCashflowAndSavings[] {
  if (norm.earliestMonthKey === null || compareMonthKeys(endMonthKey, norm.earliestMonthKey) < 0) {
    return [];
  }

  const months = enumerateMonths(norm.earliestMonthKey, endMonthKey);

  const txByMonth = new Map<MonthKey, Transaction[]>();
  for (const tx of norm.transactions) {
    const mk = monthOf(tx.date);
    if (compareMonthKeys(mk, endMonthKey) > 0) {
      continue;
    }
    const bucket = txByMonth.get(mk);
    if (bucket) {
      bucket.push(tx);
    } else {
      txByMonth.set(mk, [tx]);
    }
  }

  const openingOnBudgetByMonth = new Map<MonthKey, Paisa>();
  const openingWealthByMonth = new Map<MonthKey, ContainerPair>();
  for (const wallet of norm.wallets) {
    const mk = monthOf(wallet.openingEffectiveDate);
    if (compareMonthKeys(mk, endMonthKey) > 0) {
      continue;
    }
    if (wallet.isOnBudget) {
      openingOnBudgetByMonth.set(
        mk,
        addPaisa(openingOnBudgetByMonth.get(mk) ?? 0, wallet.openingBalancePaisa),
      );
      continue;
    }
    const container = getWealthContainerType(wallet);
    if (container !== null) {
      let pair = openingWealthByMonth.get(mk);
      if (!pair) {
        pair = makeContainerPair();
        openingWealthByMonth.set(mk, pair);
      }
      addToContainer(pair, container, wallet.openingBalancePaisa);
    }
  }

  let prevClosingOnBudget = 0;
  const runningWealth = makeContainerPair();
  let cumulativeOpeningWealth = 0;
  let cumulativeNetSavings = 0;
  let cumulativeExcludedDirectRepayments = 0;
  let cumulativeOffBudgetAdjustments = 0;
  let cumulativeOtherOffBudgetDebtDelta = 0;

  const timeline: MonthlyCashflowAndSavings[] = [];

  for (let i = 0; i < months.length; i += 1) {
    const monthKey = months[i];
    if (monthKey === undefined) {
      continue;
    }

    const introOnBudget = openingOnBudgetByMonth.get(monthKey) ?? 0;
    const introWealth = openingWealthByMonth.get(monthKey);
    const introLiquid = introWealth?.savings ?? 0;
    const introInv = introWealth?.investment ?? 0;

    const openingRolloverPaisa = i === 0 ? introOnBudget : prevClosingOnBudget;
    const introducedOpeningBalancePaisa = i === 0 ? 0 : introOnBudget;

    addToContainer(runningWealth, 'savings', introLiquid);
    addToContainer(runningWealth, 'investment', introInv);
    cumulativeOpeningWealth = addPaisa(cumulativeOpeningWealth, addPaisa(introLiquid, introInv));

    const acc = createMonthAccumulators();
    for (const tx of txByMonth.get(monthKey) ?? []) {
      const sourceWallet = norm.walletsById.get(tx.walletId);
      if (!sourceWallet) {
        continue;
      }

      switch (tx.kind) {
        case 'income': {
          if (sourceWallet.isOnBudget) {
            acc.onBudgetIncomePaisa = addPaisa(acc.onBudgetIncomePaisa, tx.totalAmountPaisa);
          } else {
            acc.offBudgetIncomePaisa = addPaisa(acc.offBudgetIncomePaisa, tx.totalAmountPaisa);
            const container = getWealthContainerType(sourceWallet);
            if (container !== null) {
              addToContainer(acc.offBudgetIncomeTo, container, tx.totalAmountPaisa);
              addToContainer(runningWealth, container, tx.totalAmountPaisa);
            }
          }
          break;
        }
        case 'expense': {
          if (sourceWallet.isOnBudget) {
            acc.onBudgetExpensePaisa = addPaisa(acc.onBudgetExpensePaisa, tx.totalAmountPaisa);
          } else {
            const container = getWealthContainerType(sourceWallet);
            if (container !== null) {
              addToContainer(acc.offBudgetChargesFrom, container, tx.totalAmountPaisa);
              addToContainer(runningWealth, container, -tx.totalAmountPaisa);
            }
          }
          break;
        }
        case 'transfer': {
          if (!isTransferWithActiveEndpoints(norm, tx) || tx.targetWalletId === null) {
            break;
          }
          const targetWallet = norm.walletsById.get(tx.targetWalletId);
          if (!targetWallet) {
            break;
          }
          applyTransferToMonth(acc, runningWealth, sourceWallet, targetWallet, tx.totalAmountPaisa);
          break;
        }
        case 'balance_adjustment': {
          if (sourceWallet.isOnBudget) {
            acc.onBudgetBalanceAdjustmentsPaisa = addPaisa(
              acc.onBudgetBalanceAdjustmentsPaisa,
              tx.totalAmountPaisa,
            );
          } else {
            const container = getWealthContainerType(sourceWallet);
            if (container !== null) {
              addToContainer(acc.adjustments, container, tx.totalAmountPaisa);
              addToContainer(runningWealth, container, tx.totalAmountPaisa);
            }
          }
          break;
        }
        case 'debt_movement':
          applyDebtMovementToMonth(norm, acc, runningWealth, sourceWallet, tx);
          break;
      }
    }

    const totalIncomePaisa = addPaisa(acc.onBudgetIncomePaisa, acc.offBudgetIncomePaisa);
    const netLendingOutflowPaisa = sumPaisa([
      acc.receivableLoansGivenPaisa,
      -acc.receivableRepaymentsReceivedPaisa,
      -acc.payableBorrowingsReceivedPaisa,
      acc.payableRepaymentsPaidPaisa,
      acc.unlinkedDebtMovementOutflowPaisa,
    ]);

    const closingOnBudgetBalancePaisa = sumPaisa([
      openingRolloverPaisa,
      introducedOpeningBalancePaisa,
      acc.onBudgetIncomePaisa,
      -acc.onBudgetExpensePaisa,
      -acc.netTransfersToOffBudgetPaisa,
      -netLendingOutflowPaisa,
      acc.onBudgetBalanceAdjustmentsPaisa,
    ]);

    const savedIntoLiquidSavingsPaisa = sumPaisa([
      acc.transfersTo.savings,
      acc.offBudgetIncomeTo.savings,
      acc.includedDirectRepaymentsTo.savings,
    ]);
    const savedIntoInvestmentsPaisa = sumPaisa([
      acc.transfersTo.investment,
      acc.offBudgetIncomeTo.investment,
      acc.includedDirectRepaymentsTo.investment,
    ]);
    const savedThisMonthPaisa = addPaisa(savedIntoLiquidSavingsPaisa, savedIntoInvestmentsPaisa);

    const withdrawnFromLiquidSavingsPaisa = sumPaisa([
      acc.transfersFrom.savings,
      acc.payableRepaymentsFrom.savings,
      acc.offBudgetChargesFrom.savings,
    ]);
    const withdrawnFromInvestmentsPaisa = sumPaisa([
      acc.transfersFrom.investment,
      acc.payableRepaymentsFrom.investment,
      acc.offBudgetChargesFrom.investment,
    ]);
    const withdrawnThisMonthPaisa = addPaisa(
      withdrawnFromLiquidSavingsPaisa,
      withdrawnFromInvestmentsPaisa,
    );

    const netSavingsPaisa = subPaisa(savedThisMonthPaisa, withdrawnThisMonthPaisa);
    const savingsRatePercent = percentRatio(BigInt(netSavingsPaisa), BigInt(totalIncomePaisa));
    const offBudgetBalanceAdjustmentsPaisa = addPaisa(
      acc.adjustments.savings,
      acc.adjustments.investment,
    );

    cumulativeNetSavings = addPaisa(cumulativeNetSavings, netSavingsPaisa);
    cumulativeExcludedDirectRepayments = addPaisa(
      cumulativeExcludedDirectRepayments,
      acc.excludedDirectRepaymentsToOffBudgetPaisa,
    );
    cumulativeOffBudgetAdjustments = addPaisa(
      cumulativeOffBudgetAdjustments,
      offBudgetBalanceAdjustmentsPaisa,
    );
    cumulativeOtherOffBudgetDebtDelta = addPaisa(
      cumulativeOtherOffBudgetDebtDelta,
      acc.otherOffBudgetDebtDeltaPaisa,
    );

    const expectedTotalWealthSavingsPaisa = sumPaisa([
      cumulativeOpeningWealth,
      cumulativeNetSavings,
      cumulativeExcludedDirectRepayments,
      cumulativeOffBudgetAdjustments,
      cumulativeOtherOffBudgetDebtDelta,
    ]);
    const actualTotalWealthSavingsPaisa = addPaisa(runningWealth.savings, runningWealth.investment);
    const reconciliationDriftPaisa = subPaisa(
      actualTotalWealthSavingsPaisa,
      expectedTotalWealthSavingsPaisa,
    );

    timeline.push({
      monthKey,
      openingRolloverPaisa,
      introducedOpeningBalancePaisa,
      onBudgetIncomePaisa: acc.onBudgetIncomePaisa,
      offBudgetIncomePaisa: acc.offBudgetIncomePaisa,
      totalIncomePaisa,
      onBudgetExpensePaisa: acc.onBudgetExpensePaisa,
      netTransfersToOffBudgetPaisa: acc.netTransfersToOffBudgetPaisa,
      netLendingOutflowPaisa,
      lendingBreakdown: {
        receivableLoansGivenPaisa: acc.receivableLoansGivenPaisa,
        receivableRepaymentsReceivedPaisa: acc.receivableRepaymentsReceivedPaisa,
        payableBorrowingsReceivedPaisa: acc.payableBorrowingsReceivedPaisa,
        payableRepaymentsPaidPaisa: acc.payableRepaymentsPaidPaisa,
        unlinkedDebtMovementOutflowPaisa: acc.unlinkedDebtMovementOutflowPaisa,
      },
      onBudgetBalanceAdjustmentsPaisa: acc.onBudgetBalanceAdjustmentsPaisa,
      closingOnBudgetBalancePaisa,
      liquidSavingsBalancePaisa: runningWealth.savings,
      investmentsBalancePaisa: runningWealth.investment,
      totalWealthSavingsPaisa: actualTotalWealthSavingsPaisa,
      savings: {
        transfersToLiquidSavingsPaisa: acc.transfersTo.savings,
        transfersToInvestmentsPaisa: acc.transfersTo.investment,
        offBudgetIncomeToLiquidSavingsPaisa: acc.offBudgetIncomeTo.savings,
        offBudgetIncomeToInvestmentsPaisa: acc.offBudgetIncomeTo.investment,
        includedDirectRepaymentsToLiquidSavingsPaisa: acc.includedDirectRepaymentsTo.savings,
        includedDirectRepaymentsToInvestmentsPaisa: acc.includedDirectRepaymentsTo.investment,
        savedIntoLiquidSavingsPaisa,
        savedIntoInvestmentsPaisa,
        savedThisMonthPaisa,
        transfersFromLiquidSavingsPaisa: acc.transfersFrom.savings,
        transfersFromInvestmentsPaisa: acc.transfersFrom.investment,
        payableRepaymentsFromLiquidSavingsPaisa: acc.payableRepaymentsFrom.savings,
        payableRepaymentsFromInvestmentsPaisa: acc.payableRepaymentsFrom.investment,
        offBudgetChargesFromLiquidSavingsPaisa: acc.offBudgetChargesFrom.savings,
        offBudgetChargesFromInvestmentsPaisa: acc.offBudgetChargesFrom.investment,
        withdrawnFromLiquidSavingsPaisa,
        withdrawnFromInvestmentsPaisa,
        withdrawnThisMonthPaisa,
        netSavingsPaisa,
        savingsRatePercent,
        excludedDirectRepaymentsToOffBudgetPaisa: acc.excludedDirectRepaymentsToOffBudgetPaisa,
        internalWealthTransfersPaisa: acc.internalWealthTransfersPaisa,
        liquidSavingsAdjustmentsPaisa: acc.adjustments.savings,
        investmentsAdjustmentsPaisa: acc.adjustments.investment,
        offBudgetBalanceAdjustmentsPaisa,
        otherOffBudgetDebtDeltaPaisa: acc.otherOffBudgetDebtDeltaPaisa,
      },
      conservation: {
        openingTotalWealthPaisa: cumulativeOpeningWealth,
        cumulativeNetSavingsPaisa: cumulativeNetSavings,
        cumulativeExcludedDirectRepaymentsPaisa: cumulativeExcludedDirectRepayments,
        cumulativeOffBudgetBalanceAdjustmentsPaisa: cumulativeOffBudgetAdjustments,
        cumulativeOtherOffBudgetDebtDeltaPaisa: cumulativeOtherOffBudgetDebtDelta,
        expectedTotalWealthSavingsPaisa,
        actualTotalWealthSavingsPaisa,
        reconciliationDriftPaisa,
      },
    });

    prevClosingOnBudget = closingOnBudgetBalancePaisa;
  }

  return timeline;
}

export function mapTimelineToSavingsLedger(
  timeline: readonly MonthlyCashflowAndSavings[],
): SavingsLedgerRow[] {
  return timeline.map((row) => ({
    monthKey: row.monthKey,
    totalIncomePaisa: row.totalIncomePaisa,
    savedThisMonthPaisa: row.savings.savedThisMonthPaisa,
    withdrawnThisMonthPaisa: row.savings.withdrawnThisMonthPaisa,
    netSavingsPaisa: row.savings.netSavingsPaisa,
    savingsRatePercent: row.savings.savingsRatePercent,
    savedIntoLiquidSavingsPaisa: row.savings.savedIntoLiquidSavingsPaisa,
    savedIntoInvestmentsPaisa: row.savings.savedIntoInvestmentsPaisa,
    withdrawnFromLiquidSavingsPaisa: row.savings.withdrawnFromLiquidSavingsPaisa,
    withdrawnFromInvestmentsPaisa: row.savings.withdrawnFromInvestmentsPaisa,
    endingLiquidSavingsBalancePaisa: row.liquidSavingsBalancePaisa,
    endingInvestmentsBalancePaisa: row.investmentsBalancePaisa,
    endingTotalWealthSavingsPaisa: row.totalWealthSavingsPaisa,
  }));
}

export function computeNetWorthFromNormalized(
  norm: NormalizedSnapshot,
  asOf: BalanceAsOf,
): NetWorthSummary {
  const asOfDate = resolveAsOfDate(asOf);
  const walletBalances = computeWalletBalancesFromNormalized(norm, asOfDate);

  const onBudgetTotalPaisa = sumPaisa(
    walletBalances.filter((w) => w.isOnBudget).map((w) => w.balancePaisa),
  );
  const offBudgetTotalPaisa = sumPaisa(
    walletBalances.filter((w) => !w.isOnBudget).map((w) => w.balancePaisa),
  );
  const liquidSavingsBalancePaisa = sumPaisa(
    walletBalances
      .filter((w) => !w.isOnBudget && w.containerType === 'savings')
      .map((w) => w.balancePaisa),
  );
  const investmentsBalancePaisa = sumPaisa(
    walletBalances
      .filter((w) => !w.isOnBudget && w.containerType === 'investment')
      .map((w) => w.balancePaisa),
  );
  const totalWealthSavingsPaisa = addPaisa(liquidSavingsBalancePaisa, investmentsBalancePaisa);
  const baseNetWorthPaisa = addPaisa(onBudgetTotalPaisa, offBudgetTotalPaisa);

  const contactBalances = computeContactBalancesFromNormalized(norm, asOfDate);
  const totalReceivablesOutstandingPaisa = sumPaisa(
    contactBalances.filter((c) => c.direction === 'receivable').map((c) => c.outstandingPaisa),
  );
  const totalPayablesOutstandingPaisa = sumPaisa(
    contactBalances.filter((c) => c.direction === 'payable').map((c) => c.outstandingPaisa),
  );
  const netWorthWithDebtPaisa = subPaisa(
    addPaisa(baseNetWorthPaisa, totalReceivablesOutstandingPaisa),
    totalPayablesOutstandingPaisa,
  );

  return {
    asOfDate,
    walletBalances,
    onBudgetTotalPaisa,
    offBudgetTotalPaisa,
    liquidSavingsBalancePaisa,
    investmentsBalancePaisa,
    totalWealthSavingsPaisa,
    baseNetWorthPaisa,
    contactBalances,
    totalReceivablesOutstandingPaisa,
    totalPayablesOutstandingPaisa,
    netWorthWithDebtPaisa,
  };
}

export function computeWalletBalances(
  snapshot: AccountingSnapshot,
  asOf: BalanceAsOf,
): WalletBalance[] {
  const norm = normalizeSnapshot(snapshot);
  return computeWalletBalancesFromNormalized(norm, resolveAsOfDate(asOf));
}

export function computeNetWorth(snapshot: AccountingSnapshot, asOf: BalanceAsOf): NetWorthSummary {
  return computeNetWorthFromNormalized(normalizeSnapshot(snapshot), asOf);
}

export function computeMonthlyCashflowAndSavings(
  snapshot: AccountingSnapshot,
  targetMonthKey: MonthKey,
): MonthlyCashflowAndSavings {
  const norm = normalizeSnapshot(snapshot);
  const timeline = buildMonthlyTimeline(norm, targetMonthKey);
  return (
    timeline.find((m) => m.monthKey === targetMonthKey) ?? createZeroMonthlyCashflow(targetMonthKey)
  );
}

export function computeSavingsLedger(
  snapshot: AccountingSnapshot,
  endMonthKey: MonthKey,
): SavingsLedgerRow[] {
  const norm = normalizeSnapshot(snapshot);
  return mapTimelineToSavingsLedger(buildMonthlyTimeline(norm, endMonthKey));
}

import { compareMonthKeys, prevMonth, type MonthKey } from '../calendar';
import { addPaisa, divBigIntHalfUp, subPaisa, sumPaisa, type Paisa } from '../money';
import { computeNetWorth } from './ledger-and-balances';
import {
  ceilDivBigInt,
  expandExpenseLines,
  monthOf,
  normalizeSnapshot,
  percentRatio,
  ratioToRoundedNumber,
  type NormalizedSnapshot,
} from './normalize';
import type {
  AccountingSnapshot,
  EmergencyRunwaySummary,
  SinkingFundItem,
  SinkingFundsSummary,
} from './types';

export function computeEmergencyRunwayFromNormalized(
  norm: NormalizedSnapshot,
  targetMonthKey: MonthKey,
  liquidSavingsBalancePaisa: Paisa,
  totalWealthSavingsPaisa: Paisa,
): EmergencyRunwaySummary {
  const essentialByMonth = new Map<MonthKey, Paisa>();
  const lastCompletedMonth = prevMonth(targetMonthKey);

  for (const tx of norm.transactions) {
    if (tx.kind !== 'expense') {
      continue;
    }
    const wallet = norm.walletsById.get(tx.walletId);
    if (!wallet || !wallet.isOnBudget) {
      continue;
    }
    const mk = monthOf(tx.date);
    if (compareMonthKeys(mk, lastCompletedMonth) > 0) {
      continue;
    }
    const lines = expandExpenseLines(tx, norm.splitsByTxId);
    for (const line of lines) {
      if (line.necessity === 'essential') {
        essentialByMonth.set(mk, addPaisa(essentialByMonth.get(mk) ?? 0, line.amountPaisa));
      }
    }
  }

  const positiveMonths = [...essentialByMonth.entries()]
    .filter(([, amount]) => amount > 0)
    .sort(([a], [b]) => compareMonthKeys(a, b));

  const sampleEntries = positiveMonths.slice(-3);
  const sampleMonths = sampleEntries.map(([mk]) => mk);

  if (sampleEntries.length === 0) {
    return {
      monthKey: targetMonthKey,
      liquidSavingsBalancePaisa,
      totalWealthSavingsPaisa,
      sampleMonths: [],
      avgMonthlyEssentialExpensePaisa: null,
      runwayMonths: null,
      totalWealthRunwayMonths: null,
    };
  }

  const countBig = BigInt(sampleEntries.length);
  const sumEssentialBig = sampleEntries.reduce((acc, [, amt]) => acc + BigInt(amt), 0n);
  const avgMonthlyEssentialExpensePaisa = Number(divBigIntHalfUp(sumEssentialBig, countBig));

  // Rational exactness: balance / (sum / count) === (balance * count) / sum (zero double-rounding).
  const clampedLiquid = liquidSavingsBalancePaisa > 0 ? BigInt(liquidSavingsBalancePaisa) : 0n;
  const clampedWealth = totalWealthSavingsPaisa > 0 ? BigInt(totalWealthSavingsPaisa) : 0n;

  const runwayMonths = ratioToRoundedNumber(clampedLiquid * countBig, sumEssentialBig);
  const totalWealthRunwayMonths = ratioToRoundedNumber(clampedWealth * countBig, sumEssentialBig);

  return {
    monthKey: targetMonthKey,
    liquidSavingsBalancePaisa,
    totalWealthSavingsPaisa,
    sampleMonths,
    avgMonthlyEssentialExpensePaisa,
    runwayMonths,
    totalWealthRunwayMonths,
  };
}

export function computeSinkingFundsFromNormalized(
  norm: NormalizedSnapshot,
  monthKey: MonthKey,
  liquidSavingsBalancePaisa: Paisa,
): SinkingFundsSummary {
  const activeGoals = norm.savingsGoals
    .filter((g) => !g.isArchived)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  const goals: SinkingFundItem[] = activeGoals.map((goal) => {
    const rawRemaining = subPaisa(goal.targetAmountPaisa, goal.allocatedAmountPaisa);
    const remainingNeededPaisa = rawRemaining > 0 ? rawRemaining : 0;
    const progressPercent = percentRatio(
      BigInt(goal.allocatedAmountPaisa),
      BigInt(goal.targetAmountPaisa),
    );

    let remainingMonths: number | null = null;
    let monthlyRequiredPaisa: Paisa | null = null;

    if (goal.targetDate !== null) {
      const targetMonth = monthOf(goal.targetDate);
      const diff = compareMonthKeys(targetMonth, monthKey) + 1;
      remainingMonths = diff >= 1 ? diff : 1;
      monthlyRequiredPaisa =
        remainingNeededPaisa === 0
          ? 0
          : Number(ceilDivBigInt(BigInt(remainingNeededPaisa), BigInt(remainingMonths)));
    } else if (remainingNeededPaisa === 0) {
      monthlyRequiredPaisa = 0;
    }

    return {
      goalId: goal.id,
      name: goal.name,
      targetAmountPaisa: goal.targetAmountPaisa,
      allocatedAmountPaisa: goal.allocatedAmountPaisa,
      remainingNeededPaisa,
      targetDate: goal.targetDate,
      remainingMonths,
      monthlyRequiredPaisa,
      progressPercent,
      icon: goal.icon,
      color: goal.color,
      sortOrder: goal.sortOrder,
    };
  });

  const totalAllocatedPaisa = sumPaisa(goals.map((g) => g.allocatedAmountPaisa));
  const unallocatedSavingsPaisa = subPaisa(liquidSavingsBalancePaisa, totalAllocatedPaisa);
  const isOverAllocated = unallocatedSavingsPaisa < 0;
  const overAllocatedAmountPaisa = isOverAllocated ? -unallocatedSavingsPaisa : 0;

  return {
    monthKey,
    liquidSavingsBalancePaisa,
    totalAllocatedPaisa,
    unallocatedSavingsPaisa,
    isOverAllocated,
    overAllocatedAmountPaisa,
    goals,
  };
}

export function computeEmergencyRunway(
  snapshot: AccountingSnapshot,
  targetMonthKey: MonthKey,
): EmergencyRunwaySummary {
  const norm = normalizeSnapshot(snapshot);
  const netWorth = computeNetWorth(snapshot, { kind: 'month', monthKey: targetMonthKey });
  return computeEmergencyRunwayFromNormalized(
    norm,
    targetMonthKey,
    netWorth.liquidSavingsBalancePaisa,
    netWorth.totalWealthSavingsPaisa,
  );
}

export function computeSinkingFunds(
  snapshot: AccountingSnapshot,
  monthKey: MonthKey,
): SinkingFundsSummary {
  const norm = normalizeSnapshot(snapshot);
  const netWorth = computeNetWorth(snapshot, { kind: 'month', monthKey });
  return computeSinkingFundsFromNormalized(norm, monthKey, netWorth.liquidSavingsBalancePaisa);
}

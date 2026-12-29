import { compareMonthKeys, listScheduledDatesInMonth, type MonthKey } from '../calendar';
import { subPaisa, sumPaisa, type Paisa } from '../money';
import { computeMonthlyCashflowAndSavings } from './ledger-and-balances';
import { compareAscii, monthOf, normalizeSnapshot, type NormalizedSnapshot } from './normalize';
import type {
  AccountingSnapshot,
  OverdueBillItem,
  ReservedBillItem,
  SafeToSpendSummary,
} from './types';

function addRuleCycle(map: Map<string, Set<string>>, ruleId: string, cycleKey: string): void {
  let set = map.get(ruleId);
  if (!set) {
    set = new Set<string>();
    map.set(ruleId, set);
  }
  set.add(cycleKey);
}

function hasRuleCycle(
  map: ReadonlyMap<string, ReadonlySet<string>>,
  ruleId: string,
  cycleKey: string,
): boolean {
  return map.get(ruleId)?.has(cycleKey) ?? false;
}

export function computeSafeToSpendFromNormalized(
  norm: NormalizedSnapshot,
  monthKey: MonthKey,
  onBudgetBalancePaisa: Paisa,
): SafeToSpendSummary {
  const paidTxCycles = new Map<string, Set<string>>();
  for (const tx of norm.transactions) {
    if (tx.kind === 'expense' && tx.recurringRuleId !== null && tx.recurringCycleKey !== null) {
      addRuleCycle(paidTxCycles, tx.recurringRuleId, tx.recurringCycleKey);
    }
  }

  const reservedBills: ReservedBillItem[] = [];
  const overduePriorMonthBills: OverdueBillItem[] = [];
  const seenCycles = new Map<string, Set<string>>();

  // 1. Honor active materialized occurrences first (pending in M reserves; pending < M is overdue).
  for (const occ of norm.recurringOccurrences) {
    const rule = norm.rulesById.get(occ.ruleId);
    if (!rule || rule.isPaused) {
      continue;
    }
    addRuleCycle(seenCycles, occ.ruleId, occ.cycleKey);

    if (occ.status !== 'pending' || hasRuleCycle(paidTxCycles, occ.ruleId, occ.cycleKey)) {
      continue;
    }

    const occMonth = monthOf(occ.scheduledDate);
    const amountPaisa = occ.actualAmountPaisa ?? rule.amountPaisa;
    if (occMonth === monthKey) {
      reservedBills.push({
        occurrenceId: occ.id,
        ruleId: rule.id,
        title: rule.title,
        cycleKey: occ.cycleKey,
        scheduledDate: occ.scheduledDate,
        amountPaisa,
        mode: rule.mode,
        isVirtual: false,
      });
    } else if (compareMonthKeys(occMonth, monthKey) < 0) {
      overduePriorMonthBills.push({
        occurrenceId: occ.id,
        ruleId: rule.id,
        title: rule.title,
        cycleKey: occ.cycleKey,
        scheduledDate: occ.scheduledDate,
        amountPaisa,
        mode: rule.mode,
      });
    }
  }

  // 2. Synthesize virtual pending reserves for unmaterialized scheduled occurrences in `monthKey`.
  for (const rule of norm.recurringRules) {
    if (rule.isPaused) {
      continue;
    }
    const scheduled = listScheduledDatesInMonth(
      {
        frequency: rule.frequency,
        dueDay: rule.dueDay,
        anchorDate: rule.anchorDate,
      },
      monthKey,
    );
    for (const item of scheduled) {
      if (
        hasRuleCycle(seenCycles, rule.id, item.cycleKey) ||
        hasRuleCycle(paidTxCycles, rule.id, item.cycleKey)
      ) {
        continue;
      }
      reservedBills.push({
        occurrenceId: null,
        ruleId: rule.id,
        title: rule.title,
        cycleKey: item.cycleKey,
        scheduledDate: item.scheduledDate,
        amountPaisa: rule.amountPaisa,
        mode: rule.mode,
        isVirtual: true,
      });
    }
  }

  reservedBills.sort(
    (a, b) => compareAscii(a.scheduledDate, b.scheduledDate) || compareAscii(a.ruleId, b.ruleId),
  );
  overduePriorMonthBills.sort(
    (a, b) => compareAscii(a.scheduledDate, b.scheduledDate) || compareAscii(a.ruleId, b.ruleId),
  );

  const unpaidReservedFixedBillsPaisa = sumPaisa(reservedBills.map((b) => b.amountPaisa));
  const safeToSpendPaisa = subPaisa(onBudgetBalancePaisa, unpaidReservedFixedBillsPaisa);

  return {
    monthKey,
    onBudgetBalancePaisa,
    unpaidReservedFixedBillsPaisa,
    safeToSpendPaisa,
    reservedBills,
    overduePriorMonthBills,
  };
}

export function computeSafeToSpend(
  snapshot: AccountingSnapshot,
  monthKey: MonthKey,
  onBudgetBalancePaisaOverride?: Paisa,
): SafeToSpendSummary {
  const norm = normalizeSnapshot(snapshot);
  const onBudgetBalancePaisa =
    onBudgetBalancePaisaOverride ??
    computeMonthlyCashflowAndSavings(snapshot, monthKey).closingOnBudgetBalancePaisa;
  return computeSafeToSpendFromNormalized(norm, monthKey, onBudgetBalancePaisa);
}

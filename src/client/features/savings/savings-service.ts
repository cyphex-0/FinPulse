import { computeFullAccountingState } from '../../../shared/accounting';
import { percentRatio } from '../../../shared/accounting/normalize';
import type {
  AccountingSnapshot,
  EmergencyRunwaySummary,
  SavingsConservationCheck,
  SavingsFlowBreakdown,
  SavingsLedgerRow,
  SinkingFundsSummary,
} from '../../../shared/accounting/types';
import { isValidLocalDate, type LocalDate, type MonthKey } from '../../../shared/calendar';
import { DEFAULT_INCLUDE_DIRECT_REPAYMENTS_IN_MONTHLY_SAVINGS } from '../../../shared/constants';
import { addPaisa, assertSafePaisa, subPaisa, type Paisa } from '../../../shared/money';
import type { AppPreferences, SavingsGoal } from '../../../shared/schema';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox, SyncedBatchWriteOp } from '../../sync/outbox';
import { upsertAppPreferences } from '../transactions/transaction-service';

export interface SavingsWealthHeaderViewModel {
  readonly liquidSavingsBalancePaisa: Paisa;
  readonly investmentsBalancePaisa: Paisa;
  readonly totalWealthSavingsPaisa: Paisa;
}

export interface SavingsTransparencyViewModel {
  readonly monthKey: MonthKey;
  readonly totalIncomePaisa: Paisa;
  readonly onBudgetIncomePaisa: Paisa;
  readonly offBudgetIncomePaisa: Paisa;
  readonly savings: SavingsFlowBreakdown;
  readonly savingsTargetPaisa: Paisa | null;
  readonly savingsUsagePercent: number | null;
  readonly metSavingsTargetStreak: number;
  readonly includeDirectRepaymentsInMonthlySavings: boolean;
}

export interface SavingsCenterViewModel {
  readonly monthKey: MonthKey;
  readonly wealth: SavingsWealthHeaderViewModel;
  readonly transparency: SavingsTransparencyViewModel;
  readonly sinkingFunds: SinkingFundsSummary;
  readonly runway: EmergencyRunwaySummary;
  readonly savingsLedgerDesc: readonly SavingsLedgerRow[];
  readonly conservation: SavingsConservationCheck;
}

export interface ProjectedSinkingAllocation {
  readonly projectedTotalAllocatedPaisa: Paisa;
  readonly projectedUnallocatedSavingsPaisa: Paisa;
  readonly isOverAllocated: boolean;
  readonly overAllocatedAmountPaisa: Paisa;
}

export interface CreateSavingsGoalInput {
  id?: string;
  name: string;
  targetAmountPaisa: Paisa;
  allocatedAmountPaisa?: Paisa;
  targetDate?: LocalDate | null;
  icon?: string;
  color?: string;
}

export interface UpdateSavingsGoalInput {
  id: string;
  name: string;
  targetAmountPaisa: Paisa;
  allocatedAmountPaisa: Paisa;
  targetDate?: LocalDate | null;
  icon: string;
  color: string;
}

/**
 * Computes the complete Module 5 Savings Center view model strictly from a single
 * Phase 3 `computeFullAccountingState` invocation.
 */
export function buildSavingsCenterViewModel(
  snapshot: AccountingSnapshot,
  monthKey: MonthKey,
  todayLocalDate: LocalDate,
): SavingsCenterViewModel {
  const full = computeFullAccountingState(snapshot, monthKey, { todayLocalDate });
  const { cashflow, netWorth, limits, streaks, sinkingFunds, runway, savingsLedger } = full;

  const savingsTargetPaisa = limits.savingsTargetPaisa;
  const savingsUsagePercent =
    savingsTargetPaisa !== null && savingsTargetPaisa > 0
      ? percentRatio(BigInt(cashflow.savings.netSavingsPaisa), BigInt(savingsTargetPaisa))
      : null;

  return {
    monthKey,
    wealth: {
      liquidSavingsBalancePaisa: netWorth.liquidSavingsBalancePaisa,
      investmentsBalancePaisa: netWorth.investmentsBalancePaisa,
      totalWealthSavingsPaisa: netWorth.totalWealthSavingsPaisa,
    },
    transparency: {
      monthKey,
      totalIncomePaisa: cashflow.totalIncomePaisa,
      onBudgetIncomePaisa: cashflow.onBudgetIncomePaisa,
      offBudgetIncomePaisa: cashflow.offBudgetIncomePaisa,
      savings: cashflow.savings,
      savingsTargetPaisa,
      savingsUsagePercent,
      metSavingsTargetStreak: streaks.metSavingsTargetStreak,
      includeDirectRepaymentsInMonthlySavings:
        snapshot.preferences?.includeDirectRepaymentsInMonthlySavings ??
        DEFAULT_INCLUDE_DIRECT_REPAYMENTS_IN_MONTHLY_SAVINGS,
    },
    sinkingFunds,
    runway,
    savingsLedgerDesc: savingsLedger.toReversed(),
    conservation: cashflow.conservation,
  };
}

/**
 * Computes projected `Unallocated Savings` when creating or editing a Sinking Fund.
 * - Creating a new goal adds `draftAllocatedPaisa` to `currentTotalAllocatedPaisa`.
 * - Editing an ACTIVE goal subtracts `originalGoal.allocatedAmountPaisa` before adding
 *   `draftAllocatedPaisa` (zero double-counting).
 * - Editing an ARCHIVED goal leaves `currentTotalAllocatedPaisa` unchanged because
 *   archived pots are excluded from active allocations until restored.
 */
export function computeProjectedSinkingAllocation(
  liquidSavingsBalancePaisa: Paisa,
  currentTotalAllocatedPaisa: Paisa,
  originalGoal: Pick<SavingsGoal, 'allocatedAmountPaisa' | 'isArchived'> | null,
  draftAllocatedPaisa: Paisa,
): ProjectedSinkingAllocation {
  const safeLiquid = assertSafePaisa(liquidSavingsBalancePaisa, 'Liquid savings balance');
  const safeCurrent = assertSafePaisa(currentTotalAllocatedPaisa, 'Current total allocated');
  const safeDraft = assertSafePaisa(draftAllocatedPaisa, 'Draft allocated amount');

  let projectedTotalAllocatedPaisa: Paisa;
  if (originalGoal === null) {
    projectedTotalAllocatedPaisa = addPaisa(safeCurrent, safeDraft);
  } else if (originalGoal.isArchived) {
    projectedTotalAllocatedPaisa = safeCurrent;
  } else {
    projectedTotalAllocatedPaisa = addPaisa(
      subPaisa(safeCurrent, originalGoal.allocatedAmountPaisa),
      safeDraft,
    );
  }

  const projectedUnallocatedSavingsPaisa = subPaisa(safeLiquid, projectedTotalAllocatedPaisa);
  const isOverAllocated = projectedUnallocatedSavingsPaisa < 0;
  return {
    projectedTotalAllocatedPaisa,
    projectedUnallocatedSavingsPaisa,
    isOverAllocated,
    overAllocatedAmountPaisa: isOverAllocated ? -projectedUnallocatedSavingsPaisa : 0,
  };
}

/**
 * Formats runway months concisely (whole numbers without `.0`, fractional to 1 decimal,
 * `null` rendered as em dash `—`).
 */
export function formatRunwayMonths(months: number | null): string {
  if (months === null || !Number.isFinite(months)) {
    return '—';
  }
  const rounded = Math.round(months * 10) / 10;
  return Number.isInteger(rounded) ? `${String(rounded)} mo` : `${rounded.toFixed(1)} mo`;
}

function validateGoalName(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error('Enter a goal name.');
  }
  if (trimmed.length > 120) {
    throw new Error('Goal name must be 120 characters or fewer.');
  }
  return trimmed;
}

function validateTargetDate(raw: LocalDate | null | undefined): LocalDate | null {
  if (raw === undefined || raw === null || raw.trim().length === 0) {
    return null;
  }
  const trimmed = raw.trim();
  if (!isValidLocalDate(trimmed)) {
    throw new Error('Target date must be a valid YYYY-MM-DD date.');
  }
  return trimmed;
}

/**
 * Creates a Sinking Fund (Savings Goal). Deliberately permits over-allocation above
 * `LiquidSavingsBalance` so users can plan ahead (UI shows a non-blocking amber warning).
 */
export async function createSavingsGoal(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: CreateSavingsGoalInput,
): Promise<SavingsGoal> {
  const name = validateGoalName(input.name);
  const targetAmountPaisa = assertSafePaisa(input.targetAmountPaisa, 'Target amount');
  if (targetAmountPaisa <= 0) {
    throw new Error('Target amount must be greater than 0.');
  }
  const allocatedAmountPaisa = assertSafePaisa(input.allocatedAmountPaisa ?? 0, 'Allocated amount');
  if (allocatedAmountPaisa < 0) {
    throw new Error('Allocated amount cannot be negative.');
  }
  const targetDate = validateTargetDate(input.targetDate);

  const existing = (await db.savingsGoals.toArray()).filter((g) => g.deletedAt === null);
  const maxOrder = existing.reduce((max, g) => Math.max(max, g.sortOrder), -1);

  return outbox.putSyncedRecord('savingsGoals', {
    id: input.id ?? crypto.randomUUID(),
    name,
    targetAmountPaisa,
    allocatedAmountPaisa,
    targetDate,
    icon: input.icon?.trim() || 'piggy-bank',
    color: input.color?.trim() || '#047857',
    sortOrder: maxOrder + 1,
    isArchived: false,
  });
}

export async function updateSavingsGoal(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: UpdateSavingsGoalInput,
): Promise<SavingsGoal> {
  const existing = await db.savingsGoals.get(input.id);
  if (existing === undefined || existing.deletedAt !== null) {
    throw new Error('Savings goal was not found.');
  }
  const name = validateGoalName(input.name);
  const targetAmountPaisa = assertSafePaisa(input.targetAmountPaisa, 'Target amount');
  if (targetAmountPaisa <= 0) {
    throw new Error('Target amount must be greater than 0.');
  }
  const allocatedAmountPaisa = assertSafePaisa(input.allocatedAmountPaisa, 'Allocated amount');
  if (allocatedAmountPaisa < 0) {
    throw new Error('Allocated amount cannot be negative.');
  }
  const targetDate = validateTargetDate(input.targetDate);

  return outbox.putSyncedRecord('savingsGoals', {
    ...existing,
    name,
    targetAmountPaisa,
    allocatedAmountPaisa,
    targetDate,
    icon: input.icon.trim() || existing.icon,
    color: input.color.trim() || existing.color,
  });
}

export async function reorderSavingsGoals(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  orderedIds: readonly string[],
): Promise<void> {
  const all = await db.savingsGoals.toArray();
  const byId = new Map(all.filter((g) => g.deletedAt === null).map((g) => [g.id, g]));
  const ops: SyncedBatchWriteOp[] = [];
  for (let i = 0; i < orderedIds.length; i += 1) {
    const id = orderedIds[i];
    if (id === undefined) continue;
    const goal = byId.get(id);
    if (goal !== undefined && goal.sortOrder !== i) {
      ops.push({
        table: 'savingsGoals',
        record: { ...goal, sortOrder: i },
      });
    }
  }
  if (ops.length > 0) {
    await outbox.putSyncedRecordsBatch(ops);
  }
}

export async function archiveSavingsGoal(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  id: string,
): Promise<SavingsGoal> {
  const existing = await db.savingsGoals.get(id);
  if (existing === undefined || existing.deletedAt !== null) {
    throw new Error('Savings goal was not found.');
  }
  return outbox.putSyncedRecord('savingsGoals', { ...existing, isArchived: true });
}

export async function unarchiveSavingsGoal(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  id: string,
): Promise<SavingsGoal> {
  const existing = await db.savingsGoals.get(id);
  if (existing === undefined || existing.deletedAt !== null) {
    throw new Error('Savings goal was not found.');
  }
  return outbox.putSyncedRecord('savingsGoals', { ...existing, isArchived: false });
}

export async function softDeleteSavingsGoal(
  outbox: SyncOutbox,
  _db: FinPulseDatabase,
  id: string,
): Promise<void> {
  await outbox.softDeleteSyncedRecord('savingsGoals', id);
}

/**
 * Persists PRD Module 9 Home Dashboard setting: whether to show All-Time Total Wealth
 * & Liquid Savings inside the Home Monthly Savings Card.
 */
export async function updateShowAllTimeSavingsOnHome(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  enabled: boolean,
): Promise<AppPreferences> {
  return upsertAppPreferences(outbox, db, {
    showAllTimeSavingsOnHome: enabled,
  });
}

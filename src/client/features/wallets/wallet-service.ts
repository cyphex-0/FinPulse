import { computeWalletBalances } from '../../../shared/accounting/ledger-and-balances';
import type { AccountingSnapshot } from '../../../shared/accounting/types';
import { isValidLocalDate, type LocalDate } from '../../../shared/calendar';
import { assertSafePaisa, subPaisa, type Paisa } from '../../../shared/money';
import type { Transaction, Wallet } from '../../../shared/schema';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox, SyncedBatchWriteOp } from '../../sync/outbox';

export type WalletContainerType = Wallet['containerType'];

export interface SelectableWalletOptions {
  filter?: 'all' | 'on_budget' | 'off_budget';
  includeWalletIds?: readonly string[];
}

export interface CreateWalletInput {
  id?: string;
  name: string;
  icon: string;
  color: string;
  isOnBudget: boolean;
  containerType: WalletContainerType;
  isDefault?: boolean;
  openingBalancePaisa: Paisa;
  openingEffectiveDate: LocalDate;
  sortOrder?: number;
}

export interface UpdateWalletPatch {
  name?: string;
  icon?: string;
  color?: string;
  isOnBudget?: boolean;
  containerType?: WalletContainerType;
  isDefault?: boolean;
  openingBalancePaisa?: Paisa;
  openingEffectiveDate?: LocalDate;
}

export interface ArchiveOrDeleteWalletResult {
  action: 'archived' | 'deleted';
  promotedDefaultWalletId: string | null;
}

export interface ReconcileWalletInput {
  walletId: string;
  actualCountedPaisa: Paisa;
  adjustmentDate: LocalDate;
  occurredAt?: string;
  note?: string | null;
  transactionId?: string;
}

export interface ReconcileWalletResult {
  adjusted: boolean;
  previousBalancePaisa: Paisa;
  actualCountedPaisa: Paisa;
  deltaPaisa: Paisa;
  adjustmentDate: LocalDate;
  transaction: Transaction | null;
}

export function validateBudgetContainerPair(
  isOnBudget: boolean,
  containerType: WalletContainerType,
): void {
  if (isOnBudget && containerType !== 'spending') {
    throw new Error('On-Budget wallets must use the "spending" container type.');
  }
  if (!isOnBudget && containerType === 'spending') {
    throw new Error('Off-Budget wallets must use either "savings" or "investment" container type.');
  }
}

function normalizeWalletName(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error('Wallet name cannot be empty.');
  }
  if (trimmed.length > 100) {
    throw new Error('Wallet name must be 100 characters or fewer.');
  }
  return trimmed;
}

function normalizeEffectiveDate(date: LocalDate): LocalDate {
  if (!isValidLocalDate(date)) {
    throw new Error('Opening effective date must be a valid YYYY-MM-DD date.');
  }
  return date;
}

export function getSelectableWallets(
  wallets: readonly Wallet[],
  options?: SelectableWalletOptions,
): Wallet[] {
  const filter = options?.filter ?? 'all';
  const includeSet = new Set(options?.includeWalletIds ?? []);
  return wallets
    .filter((w) => {
      if (w.deletedAt !== null) {
        return false;
      }
      if (filter === 'on_budget' && !w.isOnBudget) {
        return false;
      }
      if (filter === 'off_budget' && w.isOnBudget) {
        return false;
      }
      return !w.isArchived || includeSet.has(w.id);
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

export async function getWalletReferenceCount(
  db: FinPulseDatabase,
  walletId: string,
): Promise<number> {
  const [txs, rules, templates, students, debts] = await Promise.all([
    db.transactions.toArray(),
    db.recurringRules.toArray(),
    db.quickTemplates.toArray(),
    db.tuitionStudents.toArray(),
    db.debtEntries.toArray(),
  ]);

  let count = 0;
  for (const tx of txs) {
    if (tx.deletedAt === null && (tx.walletId === walletId || tx.targetWalletId === walletId)) {
      count += 1;
    }
  }
  for (const rule of rules) {
    if (rule.deletedAt === null && rule.defaultWalletId === walletId) {
      count += 1;
    }
  }
  for (const tpl of templates) {
    if (tpl.deletedAt === null && tpl.walletId === walletId) {
      count += 1;
    }
  }
  for (const student of students) {
    if (student.deletedAt === null && student.defaultWalletId === walletId) {
      count += 1;
    }
  }
  for (const debt of debts) {
    if (debt.deletedAt === null && debt.walletId === walletId) {
      count += 1;
    }
  }
  return count;
}

function pickReplacementDefault(candidates: readonly Wallet[]): Wallet | undefined {
  const sorted = [...candidates].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );
  return sorted.find((w) => w.isOnBudget) ?? sorted[0];
}

export async function createWallet(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: CreateWalletInput,
): Promise<Wallet> {
  const name = normalizeWalletName(input.name);
  validateBudgetContainerPair(input.isOnBudget, input.containerType);
  const openingBalancePaisa = assertSafePaisa(input.openingBalancePaisa, 'Opening balance');
  const openingEffectiveDate = normalizeEffectiveDate(input.openingEffectiveDate);

  const live = (await db.wallets.toArray()).filter((w) => w.deletedAt === null);
  const active = live.filter((w) => !w.isArchived);
  const hasExistingDefault = active.some((w) => w.isDefault);
  const shouldBeDefault = input.isDefault ?? !hasExistingDefault;
  const nextSort =
    input.sortOrder ?? (live.length > 0 ? Math.max(...live.map((w) => w.sortOrder)) + 1 : 0);

  const ops: SyncedBatchWriteOp[] = [];
  if (shouldBeDefault) {
    for (const w of live) {
      if (w.isDefault) {
        ops.push({ table: 'wallets', record: { ...w, isDefault: false } });
      }
    }
  }

  const newWalletId = input.id ?? crypto.randomUUID();
  ops.push({
    table: 'wallets',
    record: {
      id: newWalletId,
      name,
      icon: input.icon.trim() || 'wallet',
      color: input.color.trim() || '#10b981',
      sortOrder: nextSort,
      isOnBudget: input.isOnBudget,
      containerType: input.containerType,
      isDefault: shouldBeDefault,
      openingBalancePaisa,
      openingEffectiveDate,
      isArchived: false,
    },
  });

  const written = await outbox.putSyncedRecordsBatch(ops);
  return written[written.length - 1]?.record as Wallet;
}

export async function updateWallet(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  walletId: string,
  patch: UpdateWalletPatch,
): Promise<Wallet> {
  const live = (await db.wallets.toArray()).filter((w) => w.deletedAt === null);
  const existing = live.find((w) => w.id === walletId);
  if (!existing) {
    throw new Error('Wallet not found.');
  }

  const nextIsOnBudget = patch.isOnBudget ?? existing.isOnBudget;
  const nextContainerType = patch.containerType ?? existing.containerType;
  validateBudgetContainerPair(nextIsOnBudget, nextContainerType);

  const nextName = patch.name !== undefined ? normalizeWalletName(patch.name) : existing.name;
  const nextIcon = patch.icon !== undefined ? patch.icon.trim() || existing.icon : existing.icon;
  const nextColor =
    patch.color !== undefined ? patch.color.trim() || existing.color : existing.color;
  const nextOpeningBalance =
    patch.openingBalancePaisa !== undefined
      ? assertSafePaisa(patch.openingBalancePaisa, 'Opening balance')
      : existing.openingBalancePaisa;
  const nextOpeningDate =
    patch.openingEffectiveDate !== undefined
      ? normalizeEffectiveDate(patch.openingEffectiveDate)
      : existing.openingEffectiveDate;

  const nextIsDefault = patch.isDefault ?? existing.isDefault;
  if (existing.isDefault && !nextIsDefault) {
    const otherActiveDefaults = live.filter(
      (w) => !w.isArchived && w.id !== existing.id && w.isDefault,
    );
    if (otherActiveDefaults.length === 0) {
      throw new Error(
        'Cannot unset the sole Default wallet. Mark another active wallet as Default instead.',
      );
    }
  }

  const ops: SyncedBatchWriteOp[] = [];
  if (nextIsDefault && !existing.isArchived) {
    for (const w of live) {
      if (w.id !== existing.id && w.isDefault) {
        ops.push({ table: 'wallets', record: { ...w, isDefault: false } });
      }
    }
  }

  ops.push({
    table: 'wallets',
    record: {
      ...existing,
      name: nextName,
      icon: nextIcon,
      color: nextColor,
      isOnBudget: nextIsOnBudget,
      containerType: nextContainerType,
      isDefault: existing.isArchived ? false : nextIsDefault,
      openingBalancePaisa: nextOpeningBalance,
      openingEffectiveDate: nextOpeningDate,
    },
  });

  const written = await outbox.putSyncedRecordsBatch(ops);
  return written[written.length - 1]?.record as Wallet;
}

export async function reorderWallets(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  orderedWalletIds: readonly string[],
): Promise<Wallet[]> {
  if (orderedWalletIds.length === 0) {
    return [];
  }
  const live = (await db.wallets.toArray()).filter((w) => w.deletedAt === null);
  const byId = new Map(live.map((w) => [w.id, w]));
  const ops: SyncedBatchWriteOp[] = [];

  for (let i = 0; i < orderedWalletIds.length; i += 1) {
    const id = orderedWalletIds[i];
    if (id === undefined) {
      continue;
    }
    const wallet = byId.get(id);
    if (!wallet) {
      throw new Error('Cannot reorder a missing wallet.');
    }
    if (wallet.sortOrder !== i) {
      ops.push({
        table: 'wallets',
        record: { ...wallet, sortOrder: i },
      });
    }
  }

  if (ops.length === 0) {
    return orderedWalletIds.map((id) => byId.get(id)).filter((w): w is Wallet => w !== undefined);
  }
  const written = await outbox.putSyncedRecordsBatch(ops);
  return written.map((w) => w.record as Wallet);
}

export async function archiveOrDeleteWallet(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  walletId: string,
): Promise<ArchiveOrDeleteWalletResult> {
  const live = (await db.wallets.toArray()).filter((w) => w.deletedAt === null);
  const target = live.find((w) => w.id === walletId);
  if (!target) {
    throw new Error('Wallet not found.');
  }

  const refCount = await getWalletReferenceCount(db, walletId);
  const remainingActive = live.filter((w) => !w.isArchived && w.id !== walletId);
  const replacement = target.isDefault ? pickReplacementDefault(remainingActive) : undefined;

  if (refCount > 0) {
    const ops: SyncedBatchWriteOp[] = [
      { table: 'wallets', record: { ...target, isArchived: true, isDefault: false } },
    ];
    if (replacement) {
      ops.push({ table: 'wallets', record: { ...replacement, isDefault: true } });
    }
    await outbox.putSyncedRecordsBatch(ops);
    return {
      action: 'archived',
      promotedDefaultWalletId: replacement?.id ?? null,
    };
  }

  if (replacement) {
    await outbox.putSyncedRecord('wallets', { ...replacement, isDefault: true });
  }
  await outbox.softDeleteSyncedRecord('wallets', target.id);
  return {
    action: 'deleted',
    promotedDefaultWalletId: replacement?.id ?? null,
  };
}

export async function unarchiveWallet(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  walletId: string,
): Promise<Wallet> {
  const live = (await db.wallets.toArray()).filter((w) => w.deletedAt === null);
  const target = live.find((w) => w.id === walletId);
  if (!target) {
    throw new Error('Wallet not found.');
  }

  const hasActiveDefault = live.some((w) => !w.isArchived && w.id !== walletId && w.isDefault);
  return outbox.putSyncedRecord('wallets', {
    ...target,
    isArchived: false,
    isDefault: !hasActiveDefault,
  });
}

function makeBalanceSnapshot(
  wallets: readonly Wallet[],
  transactions: readonly Transaction[],
): AccountingSnapshot {
  return {
    wallets,
    categories: [],
    transactions,
    transactionSplits: [],
    recurringRules: [],
    recurringOccurrences: [],
    tuitionStudents: [],
    contacts: [],
    debtEntries: [],
    monthlyGoals: [],
    savingsGoals: [],
    categoryReallocations: [],
  };
}

/**
 * Reconciles a wallet's physical/actual counted balance by ALWAYS deriving
 * `previousBalancePaisa` as of the exact same `adjustmentDate` that will be
 * stamped onto the resulting `balance_adjustment` transaction (regardless of
 * whichever month the top-bar Month Switcher is viewing).
 */
export async function reconcileWalletBalance(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: ReconcileWalletInput,
): Promise<ReconcileWalletResult> {
  const adjustmentDate = normalizeEffectiveDate(input.adjustmentDate);
  const actualCountedPaisa = assertSafePaisa(input.actualCountedPaisa, 'Counted balance');

  const [wallets, transactions] = await Promise.all([
    db.wallets.toArray(),
    db.transactions.toArray(),
  ]);
  const wallet = wallets.find((w) => w.id === input.walletId && w.deletedAt === null);
  if (!wallet) {
    throw new Error('Wallet not found.');
  }

  const balances = computeWalletBalances(makeBalanceSnapshot(wallets, transactions), {
    kind: 'date',
    localDate: adjustmentDate,
  });
  const previousBalancePaisa =
    balances.find((b) => b.walletId === input.walletId)?.balancePaisa ?? 0;
  const deltaPaisa = subPaisa(actualCountedPaisa, previousBalancePaisa);

  if (deltaPaisa === 0) {
    return {
      adjusted: false,
      previousBalancePaisa,
      actualCountedPaisa,
      deltaPaisa: 0,
      adjustmentDate,
      transaction: null,
    };
  }

  const noteText =
    input.note !== undefined && input.note !== null && input.note.trim().length > 0
      ? input.note.trim()
      : 'Balance reconciliation';

  const transaction = await outbox.putSyncedRecord('transactions', {
    id: input.transactionId ?? crypto.randomUUID(),
    kind: 'balance_adjustment',
    date: adjustmentDate,
    occurredAt: input.occurredAt ?? new Date().toISOString(),
    totalAmountPaisa: deltaPaisa,
    walletId: wallet.id,
    targetWalletId: null,
    linkedParentTransactionId: null,
    subCategoryId: null,
    isSplit: false,
    necessity: 'essential',
    tags: [],
    note: noteText,
    tuitionStudentId: null,
    recurringRuleId: null,
    recurringCycleKey: null,
    sourceDebtEntryId: null,
  });

  return {
    adjusted: true,
    previousBalancePaisa,
    actualCountedPaisa,
    deltaPaisa,
    adjustmentDate,
    transaction,
  };
}

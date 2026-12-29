import Dexie, { type DexieOptions, type EntityTable } from 'dexie';
import type {
  AppPreferences,
  Category,
  CategoryReallocation,
  Contact,
  DebtEntry,
  LocalStateEntry,
  MonthlyGoal,
  QuickTemplate,
  RecurringOccurrence,
  RecurringRule,
  SavingsGoal,
  Transaction,
  TransactionSplit,
  TuitionStudent,
  Wallet,
} from '../../shared/schema';

export const DEXIE_DATABASE_NAME = 'finpulse' as const;
export const DEXIE_SCHEMA_VERSION = 1 as const;

/**
 * Mirrored local IndexedDB schema (Dexie.js v4).
 *
 * IndexedDB index caveat:
 * Unlike SQLite/D1, IndexedDB omits rows from any index where a key part is `null`.
 * Active rows carry `deletedAt: null`, so NO compound `(..., deletedAt)` indexes are
 * defined here. Instead:
 * - Single-column indexes (`date`, `walletId`, `subCategoryId`, `tuitionStudentId`,
 *   `contactId`, `monthKey`) serve active-row lookups (filter `deletedAt === null`).
 * - Standalone `deletedAt` acts as a partial index strictly for soft-deleted Trash rows.
 * - `[syncSeq+id]` indexes 100% of rows (both values are always non-null).
 * - `&[recurringRuleId+recurringCycleKey]` enforces uniqueness on non-null recurring
 *   pairs while skipping normal non-recurring rows whose keys are `null`.
 * - No boolean fields are indexed (IndexedDB forbids booleans as keys).
 */
export class FinPulseDatabase extends Dexie {
  appPreferences!: EntityTable<AppPreferences, 'id'>;
  categories!: EntityTable<Category, 'id'>;
  wallets!: EntityTable<Wallet, 'id'>;
  contacts!: EntityTable<Contact, 'id'>;
  tuitionStudents!: EntityTable<TuitionStudent, 'id'>;
  savingsGoals!: EntityTable<SavingsGoal, 'id'>;
  monthlyGoals!: EntityTable<MonthlyGoal, 'id'>;
  recurringRules!: EntityTable<RecurringRule, 'id'>;
  transactions!: EntityTable<Transaction, 'id'>;
  transactionSplits!: EntityTable<TransactionSplit, 'id'>;
  quickTemplates!: EntityTable<QuickTemplate, 'id'>;
  recurringOccurrences!: EntityTable<RecurringOccurrence, 'id'>;
  debtEntries!: EntityTable<DebtEntry, 'id'>;
  categoryReallocations!: EntityTable<CategoryReallocation, 'id'>;
  localState!: EntityTable<LocalStateEntry, 'key'>;

  constructor(name: string = DEXIE_DATABASE_NAME, options?: DexieOptions) {
    super(name, options);

    this.version(DEXIE_SCHEMA_VERSION).stores({
      appPreferences: 'id, [syncSeq+id], deletedAt',
      categories: 'id, [syncSeq+id], deletedAt, parentId, role, sortOrder',
      wallets: 'id, [syncSeq+id], deletedAt, containerType, sortOrder',
      contacts: 'id, [syncSeq+id], deletedAt, direction',
      tuitionStudents: 'id, [syncSeq+id], deletedAt, archivedFromMonth',
      savingsGoals: 'id, [syncSeq+id], deletedAt, sortOrder',
      monthlyGoals: 'id, [syncSeq+id], deletedAt, &monthKey',
      recurringRules: 'id, [syncSeq+id], deletedAt, subCategoryId, defaultWalletId',
      transactions:
        'id, [syncSeq+id], deletedAt, date, walletId, subCategoryId, tuitionStudentId, linkedParentTransactionId, &[recurringRuleId+recurringCycleKey], sourceDebtEntryId',
      transactionSplits: 'id, [syncSeq+id], deletedAt, transactionId, subCategoryId',
      quickTemplates: 'id, [syncSeq+id], deletedAt, subCategoryId, walletId, sortOrder',
      recurringOccurrences:
        'id, [syncSeq+id], deletedAt, &[ruleId+cycleKey], ruleId, scheduledDate, linkedTransactionId',
      debtEntries: 'id, [syncSeq+id], deletedAt, contactId, date, walletId, linkedTransactionId',
      categoryReallocations:
        'id, [syncSeq+id], deletedAt, monthKey, fromSubCategoryId, toSubCategoryId',
      // Device-local-only key-value store (NEVER synced, NEVER exported in backups).
      localState: 'key',
    });
  }
}

export function createFinPulseDb(
  name: string = DEXIE_DATABASE_NAME,
  options?: DexieOptions,
): FinPulseDatabase {
  return new FinPulseDatabase(name, options);
}

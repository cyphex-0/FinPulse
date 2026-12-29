import { sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/**
 * Shared sync metadata columns stamped on every synced D1 table.
 * All deletes are soft-deletes (`deleted_at`); NO `ON DELETE CASCADE` is used.
 */
function syncEnvelopeColumns() {
  return {
    id: text('id').primaryKey(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    deletedAt: text('deleted_at'),
    deviceId: text('device_id').notNull(),
    syncSeq: integer('sync_seq').notNull().default(0),
  };
}

// 1. App Preferences (singleton synced record)
export const appPreferences = sqliteTable(
  'app_preferences',
  {
    ...syncEnvelopeColumns(),
    currencySymbol: text('currency_symbol').notNull(),
    groupingMode: text('grouping_mode').notNull().$type<'western' | 'lakh_crore'>(),
    hideWholeDecimals: integer('hide_whole_decimals', { mode: 'boolean' }).notNull(),
    timezone: text('timezone').notNull(),
    presetAmountsPaisa: text('preset_amounts_paisa', { mode: 'json' }).notNull().$type<number[]>(),
    microLeakageThresholdPaisa: integer('micro_leakage_threshold_paisa').notNull(),
    microLeakageMode: text('micro_leakage_mode').notNull().$type<'want_only' | 'all'>(),
    showAllTimeSavingsOnHome: integer('show_all_time_savings_on_home', {
      mode: 'boolean',
    }).notNull(),
    includeDirectRepaymentsInMonthlySavings: integer(
      'include_direct_repayments_in_monthly_savings',
      { mode: 'boolean' },
    ).notNull(),
    dailyCheckInEnabled: integer('daily_check_in_enabled', { mode: 'boolean' }).notNull(),
    dailyCheckInTime: text('daily_check_in_time').notNull(),
    upcomingBillReminderDays: integer('upcoming_bill_reminder_days').notNull(),
    tuitionReminderEnabled: integer('tuition_reminder_enabled', { mode: 'boolean' }).notNull(),
    weeklyBackupReminderEnabled: integer('weekly_backup_reminder_enabled', {
      mode: 'boolean',
    }).notNull(),
    theme: text('theme').notNull().$type<'system' | 'light' | 'dark'>(),
    dismissedReviewMonths: text('dismissed_review_months', { mode: 'json' })
      .notNull()
      .$type<string[]>(),
  },
  (table) => [
    index('idx_app_preferences_sync_seq_id').on(table.syncSeq, table.id),
    index('idx_app_preferences_deleted_at').on(table.deletedAt),
    check('chk_app_preferences_grouping', sql`${table.groupingMode} IN ('western', 'lakh_crore')`),
    check('chk_app_preferences_micro_mode', sql`${table.microLeakageMode} IN ('want_only', 'all')`),
    check('chk_app_preferences_theme', sql`${table.theme} IN ('system', 'light', 'dark')`),
  ],
);

// 2. Categories (2-level max depth)
export const categories = sqliteTable(
  'categories',
  {
    ...syncEnvelopeColumns(),
    name: text('name').notNull(),
    parentId: text('parent_id').references((): AnySQLiteColumn => categories.id),
    role: text('role').notNull().$type<'expense' | 'income' | 'savings_investment'>(),
    icon: text('icon').notNull(),
    color: text('color').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    monthlyCapPaisa: integer('monthly_cap_paisa'),
    pinToHome: integer('pin_to_home', { mode: 'boolean' }).notNull().default(false),
    isArchived: integer('is_archived', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [
    index('idx_categories_sync_seq_id').on(table.syncSeq, table.id),
    index('idx_categories_deleted_at').on(table.deletedAt),
    index('idx_categories_parent_id').on(table.parentId),
    check('chk_categories_role', sql`${table.role} IN ('expense', 'income', 'savings_investment')`),
  ],
);

// 3. Wallets
export const wallets = sqliteTable(
  'wallets',
  {
    ...syncEnvelopeColumns(),
    name: text('name').notNull(),
    icon: text('icon').notNull(),
    color: text('color').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    isOnBudget: integer('is_on_budget', { mode: 'boolean' }).notNull(),
    containerType: text('container_type').notNull().$type<'spending' | 'savings' | 'investment'>(),
    isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
    openingBalancePaisa: integer('opening_balance_paisa').notNull().default(0),
    openingEffectiveDate: text('opening_effective_date').notNull(),
    isArchived: integer('is_archived', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [
    index('idx_wallets_sync_seq_id').on(table.syncSeq, table.id),
    index('idx_wallets_deleted_at').on(table.deletedAt),
    check(
      'chk_wallets_container_type',
      sql`${table.containerType} IN ('spending', 'savings', 'investment')`,
    ),
  ],
);

// 4. Contacts (Receivables & Payables)
export const contacts = sqliteTable(
  'contacts',
  {
    ...syncEnvelopeColumns(),
    name: text('name').notNull(),
    direction: text('direction').notNull().$type<'receivable' | 'payable'>(),
    dueDate: text('due_date'),
    note: text('note'),
    isArchived: integer('is_archived', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [
    index('idx_contacts_sync_seq_id').on(table.syncSeq, table.id),
    index('idx_contacts_deleted_at').on(table.deletedAt),
    check('chk_contacts_direction', sql`${table.direction} IN ('receivable', 'payable')`),
  ],
);

// 5. Tuition Students
export const tuitionStudents = sqliteTable(
  'tuition_students',
  {
    ...syncEnvelopeColumns(),
    name: text('name').notNull(),
    monthlyFeePaisa: integer('monthly_fee_paisa').notNull(),
    expectedSalaryDay: integer('expected_salary_day').notNull(),
    defaultWalletId: text('default_wallet_id').references(() => wallets.id),
    isArchived: integer('is_archived', { mode: 'boolean' }).notNull().default(false),
    archivedFromMonth: text('archived_from_month'),
    note: text('note'),
  },
  (table) => [
    index('idx_tuition_students_sync_seq_id').on(table.syncSeq, table.id),
    index('idx_tuition_students_deleted_at').on(table.deletedAt),
    check(
      'chk_tuition_students_salary_day',
      sql`${table.expectedSalaryDay} >= 1 AND ${table.expectedSalaryDay} <= 31`,
    ),
    check('chk_tuition_students_fee_positive', sql`${table.monthlyFeePaisa} > 0`),
  ],
);

// 6. Savings Goals (Sinking Funds)
export const savingsGoals = sqliteTable(
  'savings_goals',
  {
    ...syncEnvelopeColumns(),
    name: text('name').notNull(),
    targetAmountPaisa: integer('target_amount_paisa').notNull(),
    allocatedAmountPaisa: integer('allocated_amount_paisa').notNull().default(0),
    targetDate: text('target_date'),
    icon: text('icon').notNull(),
    color: text('color').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    isArchived: integer('is_archived', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [
    index('idx_savings_goals_sync_seq_id').on(table.syncSeq, table.id),
    index('idx_savings_goals_deleted_at').on(table.deletedAt),
    check('chk_savings_goals_target_positive', sql`${table.targetAmountPaisa} > 0`),
    check('chk_savings_goals_allocated_non_neg', sql`${table.allocatedAmountPaisa} >= 0`),
  ],
);

// 7. Monthly Goals (unique monthKey)
export const monthlyGoals = sqliteTable(
  'monthly_goals',
  {
    ...syncEnvelopeColumns(),
    monthKey: text('month_key').notNull(),
    baseSpendingLimitPaisa: integer('base_spending_limit_paisa'),
    savingsTargetPaisa: integer('savings_target_paisa'),
    neutralizationMode: text('neutralization_mode')
      .notNull()
      .$type<'none' | 'full' | 'partial' | 'fresh_start'>()
      .default('none'),
    manualPartialNeutralizePaisa: integer('manual_partial_neutralize_paisa'),
    reviewCompletedAt: text('review_completed_at'),
  },
  (table) => [
    index('idx_monthly_goals_sync_seq_id').on(table.syncSeq, table.id),
    index('idx_monthly_goals_deleted_at').on(table.deletedAt),
    uniqueIndex('uq_monthly_goals_month_key').on(table.monthKey),
    check(
      'chk_monthly_goals_neutralization_mode',
      sql`${table.neutralizationMode} IN ('none', 'full', 'partial', 'fresh_start')`,
    ),
  ],
);

// 8. Recurring Rules
export const recurringRules = sqliteTable(
  'recurring_rules',
  {
    ...syncEnvelopeColumns(),
    title: text('title').notNull(),
    amountPaisa: integer('amount_paisa').notNull(),
    subCategoryId: text('sub_category_id')
      .notNull()
      .references(() => categories.id),
    defaultWalletId: text('default_wallet_id')
      .notNull()
      .references(() => wallets.id),
    frequency: text('frequency').notNull().$type<'weekly' | 'monthly' | 'quarterly' | 'yearly'>(),
    dueDay: integer('due_day').notNull(),
    anchorDate: text('anchor_date').notNull(),
    mode: text('mode')
      .notNull()
      .$type<'reserve_manual' | 'auto_deduct'>()
      .default('reserve_manual'),
    isPaused: integer('is_paused', { mode: 'boolean' }).notNull().default(false),
    necessity: text('necessity').notNull().$type<'essential' | 'want'>().default('essential'),
    tags: text('tags', { mode: 'json' }).notNull().$type<string[]>(),
    note: text('note'),
  },
  (table) => [
    index('idx_recurring_rules_sync_seq_id').on(table.syncSeq, table.id),
    index('idx_recurring_rules_deleted_at').on(table.deletedAt),
    index('idx_recurring_rules_sub_category_id').on(table.subCategoryId),
    index('idx_recurring_rules_default_wallet_id').on(table.defaultWalletId),
    check(
      'chk_recurring_rules_frequency',
      sql`${table.frequency} IN ('weekly', 'monthly', 'quarterly', 'yearly')`,
    ),
    check('chk_recurring_rules_due_day', sql`${table.dueDay} >= 1 AND ${table.dueDay} <= 31`),
    check('chk_recurring_rules_mode', sql`${table.mode} IN ('reserve_manual', 'auto_deduct')`),
    check('chk_recurring_rules_necessity', sql`${table.necessity} IN ('essential', 'want')`),
    check('chk_recurring_rules_amount_positive', sql`${table.amountPaisa} > 0`),
  ],
);

// 9. Transactions (includes locked cashflow-isolated `debt_movement` kind)
export const transactions = sqliteTable(
  'transactions',
  {
    ...syncEnvelopeColumns(),
    kind: text('kind')
      .notNull()
      .$type<'expense' | 'income' | 'transfer' | 'balance_adjustment' | 'debt_movement'>(),
    date: text('date').notNull(),
    occurredAt: text('occurred_at').notNull(),
    totalAmountPaisa: integer('total_amount_paisa').notNull(),
    walletId: text('wallet_id')
      .notNull()
      .references(() => wallets.id),
    targetWalletId: text('target_wallet_id').references(() => wallets.id),
    linkedParentTransactionId: text('linked_parent_transaction_id').references(
      (): AnySQLiteColumn => transactions.id,
    ),
    subCategoryId: text('sub_category_id').references(() => categories.id),
    isSplit: integer('is_split', { mode: 'boolean' }).notNull().default(false),
    necessity: text('necessity').notNull().$type<'essential' | 'want'>().default('essential'),
    tags: text('tags', { mode: 'json' }).notNull().$type<string[]>(),
    note: text('note'),
    tuitionStudentId: text('tuition_student_id').references(() => tuitionStudents.id),
    recurringRuleId: text('recurring_rule_id').references(() => recurringRules.id),
    recurringCycleKey: text('recurring_cycle_key'),
    // Intentionally omits a reverse SQL FK to `debt_entries.id` to prevent a circular
    // FK with `debt_entries.linked_transaction_id` during topological sync pushes.
    sourceDebtEntryId: text('source_debt_entry_id'),
  },
  (table) => [
    index('idx_transactions_sync_seq_id').on(table.syncSeq, table.id),
    index('idx_transactions_deleted_at').on(table.deletedAt),
    index('idx_transactions_date_deleted_at').on(table.date, table.deletedAt),
    index('idx_transactions_wallet_deleted_at').on(table.walletId, table.deletedAt),
    index('idx_transactions_sub_category_deleted_at').on(table.subCategoryId, table.deletedAt),
    index('idx_transactions_tuition_deleted_at').on(table.tuitionStudentId, table.deletedAt),
    index('idx_transactions_linked_parent').on(table.linkedParentTransactionId),
    index('idx_transactions_source_debt_entry').on(table.sourceDebtEntryId),
    uniqueIndex('uq_transactions_recurring_rule_cycle')
      .on(table.recurringRuleId, table.recurringCycleKey)
      .where(sql`${table.recurringRuleId} IS NOT NULL AND ${table.recurringCycleKey} IS NOT NULL`),
    check(
      'chk_transactions_kind',
      sql`${table.kind} IN ('expense', 'income', 'transfer', 'balance_adjustment', 'debt_movement')`,
    ),
    check('chk_transactions_necessity', sql`${table.necessity} IN ('essential', 'want')`),
    check(
      'chk_transactions_recurring_pair',
      sql`(${table.recurringRuleId} IS NULL) = (${table.recurringCycleKey} IS NULL)`,
    ),
  ],
);

// 10. Transaction Splits
export const transactionSplits = sqliteTable(
  'transaction_splits',
  {
    ...syncEnvelopeColumns(),
    transactionId: text('transaction_id')
      .notNull()
      .references(() => transactions.id),
    subCategoryId: text('sub_category_id')
      .notNull()
      .references(() => categories.id),
    amountPaisa: integer('amount_paisa').notNull(),
    necessity: text('necessity').notNull().$type<'essential' | 'want'>().default('essential'),
    tags: text('tags', { mode: 'json' }).notNull().$type<string[]>(),
    note: text('note'),
  },
  (table) => [
    index('idx_transaction_splits_sync_seq_id').on(table.syncSeq, table.id),
    index('idx_transaction_splits_deleted_at').on(table.deletedAt),
    index('idx_transaction_splits_transaction_id').on(table.transactionId),
    index('idx_transaction_splits_sub_category_id').on(table.subCategoryId),
    check('chk_transaction_splits_amount_positive', sql`${table.amountPaisa} > 0`),
    check('chk_transaction_splits_necessity', sql`${table.necessity} IN ('essential', 'want')`),
  ],
);

// 11. Quick Templates
export const quickTemplates = sqliteTable(
  'quick_templates',
  {
    ...syncEnvelopeColumns(),
    title: text('title').notNull(),
    kind: text('kind').notNull().$type<'expense' | 'income'>(),
    amountPaisa: integer('amount_paisa').notNull(),
    subCategoryId: text('sub_category_id')
      .notNull()
      .references(() => categories.id),
    walletId: text('wallet_id')
      .notNull()
      .references(() => wallets.id),
    necessity: text('necessity').notNull().$type<'essential' | 'want'>().default('essential'),
    tags: text('tags', { mode: 'json' }).notNull().$type<string[]>(),
    note: text('note'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    index('idx_quick_templates_sync_seq_id').on(table.syncSeq, table.id),
    index('idx_quick_templates_deleted_at').on(table.deletedAt),
    check('chk_quick_templates_kind', sql`${table.kind} IN ('expense', 'income')`),
    check('chk_quick_templates_necessity', sql`${table.necessity} IN ('essential', 'want')`),
    check('chk_quick_templates_amount_positive', sql`${table.amountPaisa} > 0`),
  ],
);

// 12. Recurring Occurrences (unique (ruleId, cycleKey))
export const recurringOccurrences = sqliteTable(
  'recurring_occurrences',
  {
    ...syncEnvelopeColumns(),
    ruleId: text('rule_id')
      .notNull()
      .references(() => recurringRules.id),
    cycleKey: text('cycle_key').notNull(),
    scheduledDate: text('scheduled_date').notNull(),
    status: text('status').notNull().$type<'pending' | 'paid' | 'skipped'>().default('pending'),
    actualAmountPaisa: integer('actual_amount_paisa'),
    linkedTransactionId: text('linked_transaction_id').references(() => transactions.id),
  },
  (table) => [
    index('idx_recurring_occurrences_sync_seq_id').on(table.syncSeq, table.id),
    index('idx_recurring_occurrences_deleted_at').on(table.deletedAt),
    uniqueIndex('uq_recurring_occurrences_rule_cycle').on(table.ruleId, table.cycleKey),
    index('idx_recurring_occurrences_linked_tx').on(table.linkedTransactionId),
    check(
      'chk_recurring_occurrences_status',
      sql`${table.status} IN ('pending', 'paid', 'skipped')`,
    ),
  ],
);

// 13. Debt Entries
export const debtEntries = sqliteTable(
  'debt_entries',
  {
    ...syncEnvelopeColumns(),
    contactId: text('contact_id')
      .notNull()
      .references(() => contacts.id),
    eventType: text('event_type')
      .notNull()
      .$type<'new_with_wallet' | 'old_existing_due' | 'repayment'>(),
    amountPaisa: integer('amount_paisa').notNull(),
    date: text('date').notNull(),
    walletId: text('wallet_id').references(() => wallets.id),
    linkedTransactionId: text('linked_transaction_id').references(() => transactions.id),
    countsTowardMonthlySavings: integer('counts_toward_monthly_savings', { mode: 'boolean' }),
    note: text('note'),
  },
  (table) => [
    index('idx_debt_entries_sync_seq_id').on(table.syncSeq, table.id),
    index('idx_debt_entries_deleted_at').on(table.deletedAt),
    index('idx_debt_entries_contact_deleted_at').on(table.contactId, table.deletedAt),
    index('idx_debt_entries_wallet_id').on(table.walletId),
    index('idx_debt_entries_linked_tx').on(table.linkedTransactionId),
    check(
      'chk_debt_entries_event_type',
      sql`${table.eventType} IN ('new_with_wallet', 'old_existing_due', 'repayment')`,
    ),
    check('chk_debt_entries_amount_positive', sql`${table.amountPaisa} > 0`),
  ],
);

// 14. Category Reallocations (single-month scoped)
export const categoryReallocations = sqliteTable(
  'category_reallocations',
  {
    ...syncEnvelopeColumns(),
    monthKey: text('month_key').notNull(),
    fromSubCategoryId: text('from_sub_category_id')
      .notNull()
      .references(() => categories.id),
    toSubCategoryId: text('to_sub_category_id')
      .notNull()
      .references(() => categories.id),
    amountPaisa: integer('amount_paisa').notNull(),
    note: text('note'),
  },
  (table) => [
    index('idx_category_reallocations_sync_seq_id').on(table.syncSeq, table.id),
    index('idx_category_reallocations_deleted_at').on(table.deletedAt),
    index('idx_category_reallocations_month_deleted_at').on(table.monthKey, table.deletedAt),
    check('chk_category_reallocations_amount_positive', sql`${table.amountPaisa} > 0`),
    check(
      'chk_category_reallocations_distinct_cats',
      sql`${table.fromSubCategoryId} <> ${table.toSubCategoryId}`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Server-only operational tables (NEVER synced to client Dexie or backups)
// ---------------------------------------------------------------------------

/**
 * Single-row monotonic counter giving database-wide atomic `sync_seq` ordering
 * across all synced tables inside D1 `db.batch()` transactions.
 */
export const syncState = sqliteTable(
  'sync_state',
  {
    id: integer('id').primaryKey(),
    currentSeq: integer('current_seq').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check('chk_sync_state_singleton', sql`${table.id} = 1`),
    check('chk_sync_state_non_negative', sql`${table.currentSeq} >= 0`),
  ],
);

/**
 * Server-only encrypted Google Drive refresh token & backup snapshot metadata.
 * Raw refresh tokens are NEVER stored here and NEVER sent to the browser.
 */
export const driveCredentials = sqliteTable(
  'drive_credentials',
  {
    id: integer('id').primaryKey(),
    encryptedRefreshToken: text('encrypted_refresh_token').notNull(),
    encryptionIv: text('encryption_iv').notNull(),
    keyVersion: integer('key_version').notNull().default(1),
    scope: text('scope').notNull(),
    driveFolderId: text('drive_folder_id'),
    lastBackupAt: text('last_backup_at'),
    lastBackupFileId: text('last_backup_file_id'),
    lastBackupChecksum: text('last_backup_checksum'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [check('chk_drive_credentials_singleton', sql`${table.id} = 1`)],
);

export const SYNCED_TABLES = {
  appPreferences,
  categories,
  wallets,
  contacts,
  tuitionStudents,
  savingsGoals,
  monthlyGoals,
  recurringRules,
  transactions,
  transactionSplits,
  quickTemplates,
  recurringOccurrences,
  debtEntries,
  categoryReallocations,
} as const;

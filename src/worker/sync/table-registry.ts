import type { SyncEntityName } from '../../shared/constants';
import type { SyncPushRecord } from '../../shared/sync';

export type SqlColumnKind = 'text' | 'int' | 'bool' | 'json';

export interface ColumnSpec {
  readonly prop: string;
  readonly sqlCol: string;
  readonly kind: SqlColumnKind;
}

export interface TableSyncMeta {
  readonly entity: SyncEntityName;
  readonly sqlTable: string;
  readonly columns: readonly ColumnSpec[];
  readonly selectColsSql: string;
  readonly upsertSql: string;
  readonly extractUniqueKey: (record: Record<string, unknown>) => UniqueLookup | null;
}

export interface UniqueLookup {
  readonly whereCols: readonly string[];
  readonly values: readonly (string | number)[];
  readonly keyString: string;
}

const ENVELOPE_COLUMNS: readonly ColumnSpec[] = [
  { prop: 'id', sqlCol: 'id', kind: 'text' },
  { prop: 'createdAt', sqlCol: 'created_at', kind: 'text' },
  { prop: 'updatedAt', sqlCol: 'updated_at', kind: 'text' },
  { prop: 'deletedAt', sqlCol: 'deleted_at', kind: 'text' },
  { prop: 'deviceId', sqlCol: 'device_id', kind: 'text' },
];

function buildTableMeta(
  entity: SyncEntityName,
  sqlTable: string,
  extraColumns: readonly ColumnSpec[],
  extractUniqueKey: (record: Record<string, unknown>) => UniqueLookup | null = () => null,
): TableSyncMeta {
  const columns = [...ENVELOPE_COLUMNS, ...extraColumns];
  const colNames = columns.map((c) => c.sqlCol);
  const selectColsSql = [...colNames, 'sync_seq'].join(', ');
  const placeholders = columns.map((_, idx) => `?${String(idx + 1)}`).join(', ');
  const updateAssignments = columns
    .filter((c) => c.sqlCol !== 'id')
    .map((c) => `${c.sqlCol} = excluded.${c.sqlCol}`)
    .join(', ');

  const upsertSql =
    `INSERT INTO ${sqlTable} (${colNames.join(', ')}, sync_seq) ` +
    `VALUES (${placeholders}, (SELECT current_seq FROM sync_state WHERE id = 1)) ` +
    `ON CONFLICT(id) DO UPDATE SET ${updateAssignments}, ` +
    `sync_seq = (SELECT current_seq FROM sync_state WHERE id = 1) ` +
    `WHERE excluded.updated_at > ${sqlTable}.updated_at ` +
    `OR (excluded.updated_at = ${sqlTable}.updated_at AND excluded.device_id > ${sqlTable}.device_id)`;

  return {
    entity,
    sqlTable,
    columns,
    selectColsSql,
    upsertSql,
    extractUniqueKey,
  };
}

function makeUniquePairKey(a: string, b: string): string {
  return JSON.stringify([a, b]);
}

export const SYNC_TABLE_REGISTRY: Readonly<Record<SyncEntityName, TableSyncMeta>> = {
  appPreferences: buildTableMeta('appPreferences', 'app_preferences', [
    { prop: 'currencySymbol', sqlCol: 'currency_symbol', kind: 'text' },
    { prop: 'groupingMode', sqlCol: 'grouping_mode', kind: 'text' },
    { prop: 'hideWholeDecimals', sqlCol: 'hide_whole_decimals', kind: 'bool' },
    { prop: 'timezone', sqlCol: 'timezone', kind: 'text' },
    { prop: 'presetAmountsPaisa', sqlCol: 'preset_amounts_paisa', kind: 'json' },
    { prop: 'microLeakageThresholdPaisa', sqlCol: 'micro_leakage_threshold_paisa', kind: 'int' },
    { prop: 'microLeakageMode', sqlCol: 'micro_leakage_mode', kind: 'text' },
    { prop: 'showAllTimeSavingsOnHome', sqlCol: 'show_all_time_savings_on_home', kind: 'bool' },
    {
      prop: 'includeDirectRepaymentsInMonthlySavings',
      sqlCol: 'include_direct_repayments_in_monthly_savings',
      kind: 'bool',
    },
    { prop: 'dailyCheckInEnabled', sqlCol: 'daily_check_in_enabled', kind: 'bool' },
    { prop: 'dailyCheckInTime', sqlCol: 'daily_check_in_time', kind: 'text' },
    { prop: 'upcomingBillReminderDays', sqlCol: 'upcoming_bill_reminder_days', kind: 'int' },
    { prop: 'tuitionReminderEnabled', sqlCol: 'tuition_reminder_enabled', kind: 'bool' },
    { prop: 'weeklyBackupReminderEnabled', sqlCol: 'weekly_backup_reminder_enabled', kind: 'bool' },
    { prop: 'theme', sqlCol: 'theme', kind: 'text' },
    { prop: 'dismissedReviewMonths', sqlCol: 'dismissed_review_months', kind: 'json' },
  ]),
  categories: buildTableMeta('categories', 'categories', [
    { prop: 'name', sqlCol: 'name', kind: 'text' },
    { prop: 'parentId', sqlCol: 'parent_id', kind: 'text' },
    { prop: 'role', sqlCol: 'role', kind: 'text' },
    { prop: 'icon', sqlCol: 'icon', kind: 'text' },
    { prop: 'color', sqlCol: 'color', kind: 'text' },
    { prop: 'sortOrder', sqlCol: 'sort_order', kind: 'int' },
    { prop: 'monthlyCapPaisa', sqlCol: 'monthly_cap_paisa', kind: 'int' },
    { prop: 'pinToHome', sqlCol: 'pin_to_home', kind: 'bool' },
    { prop: 'isArchived', sqlCol: 'is_archived', kind: 'bool' },
  ]),
  wallets: buildTableMeta('wallets', 'wallets', [
    { prop: 'name', sqlCol: 'name', kind: 'text' },
    { prop: 'icon', sqlCol: 'icon', kind: 'text' },
    { prop: 'color', sqlCol: 'color', kind: 'text' },
    { prop: 'sortOrder', sqlCol: 'sort_order', kind: 'int' },
    { prop: 'isOnBudget', sqlCol: 'is_on_budget', kind: 'bool' },
    { prop: 'containerType', sqlCol: 'container_type', kind: 'text' },
    { prop: 'isDefault', sqlCol: 'is_default', kind: 'bool' },
    { prop: 'openingBalancePaisa', sqlCol: 'opening_balance_paisa', kind: 'int' },
    { prop: 'openingEffectiveDate', sqlCol: 'opening_effective_date', kind: 'text' },
    { prop: 'isArchived', sqlCol: 'is_archived', kind: 'bool' },
  ]),
  contacts: buildTableMeta('contacts', 'contacts', [
    { prop: 'name', sqlCol: 'name', kind: 'text' },
    { prop: 'direction', sqlCol: 'direction', kind: 'text' },
    { prop: 'dueDate', sqlCol: 'due_date', kind: 'text' },
    { prop: 'note', sqlCol: 'note', kind: 'text' },
    { prop: 'isArchived', sqlCol: 'is_archived', kind: 'bool' },
  ]),
  tuitionStudents: buildTableMeta('tuitionStudents', 'tuition_students', [
    { prop: 'name', sqlCol: 'name', kind: 'text' },
    { prop: 'monthlyFeePaisa', sqlCol: 'monthly_fee_paisa', kind: 'int' },
    { prop: 'expectedSalaryDay', sqlCol: 'expected_salary_day', kind: 'int' },
    { prop: 'defaultWalletId', sqlCol: 'default_wallet_id', kind: 'text' },
    { prop: 'isArchived', sqlCol: 'is_archived', kind: 'bool' },
    { prop: 'archivedFromMonth', sqlCol: 'archived_from_month', kind: 'text' },
    { prop: 'note', sqlCol: 'note', kind: 'text' },
  ]),
  savingsGoals: buildTableMeta('savingsGoals', 'savings_goals', [
    { prop: 'name', sqlCol: 'name', kind: 'text' },
    { prop: 'targetAmountPaisa', sqlCol: 'target_amount_paisa', kind: 'int' },
    { prop: 'allocatedAmountPaisa', sqlCol: 'allocated_amount_paisa', kind: 'int' },
    { prop: 'targetDate', sqlCol: 'target_date', kind: 'text' },
    { prop: 'icon', sqlCol: 'icon', kind: 'text' },
    { prop: 'color', sqlCol: 'color', kind: 'text' },
    { prop: 'sortOrder', sqlCol: 'sort_order', kind: 'int' },
    { prop: 'isArchived', sqlCol: 'is_archived', kind: 'bool' },
  ]),
  monthlyGoals: buildTableMeta(
    'monthlyGoals',
    'monthly_goals',
    [
      { prop: 'monthKey', sqlCol: 'month_key', kind: 'text' },
      { prop: 'baseSpendingLimitPaisa', sqlCol: 'base_spending_limit_paisa', kind: 'int' },
      { prop: 'savingsTargetPaisa', sqlCol: 'savings_target_paisa', kind: 'int' },
      { prop: 'neutralizationMode', sqlCol: 'neutralization_mode', kind: 'text' },
      {
        prop: 'manualPartialNeutralizePaisa',
        sqlCol: 'manual_partial_neutralize_paisa',
        kind: 'int',
      },
      { prop: 'reviewCompletedAt', sqlCol: 'review_completed_at', kind: 'text' },
    ],
    (record) => {
      const monthKey = record['monthKey'];
      if (typeof monthKey !== 'string') {
        return null;
      }
      return {
        whereCols: ['month_key'],
        values: [monthKey],
        keyString: `monthlyGoals:${monthKey}`,
      };
    },
  ),
  recurringRules: buildTableMeta('recurringRules', 'recurring_rules', [
    { prop: 'title', sqlCol: 'title', kind: 'text' },
    { prop: 'amountPaisa', sqlCol: 'amount_paisa', kind: 'int' },
    { prop: 'subCategoryId', sqlCol: 'sub_category_id', kind: 'text' },
    { prop: 'defaultWalletId', sqlCol: 'default_wallet_id', kind: 'text' },
    { prop: 'frequency', sqlCol: 'frequency', kind: 'text' },
    { prop: 'dueDay', sqlCol: 'due_day', kind: 'int' },
    { prop: 'anchorDate', sqlCol: 'anchor_date', kind: 'text' },
    { prop: 'mode', sqlCol: 'mode', kind: 'text' },
    { prop: 'isPaused', sqlCol: 'is_paused', kind: 'bool' },
    { prop: 'necessity', sqlCol: 'necessity', kind: 'text' },
    { prop: 'tags', sqlCol: 'tags', kind: 'json' },
    { prop: 'note', sqlCol: 'note', kind: 'text' },
  ]),
  transactions: buildTableMeta(
    'transactions',
    'transactions',
    [
      { prop: 'kind', sqlCol: 'kind', kind: 'text' },
      { prop: 'date', sqlCol: 'date', kind: 'text' },
      { prop: 'occurredAt', sqlCol: 'occurred_at', kind: 'text' },
      { prop: 'totalAmountPaisa', sqlCol: 'total_amount_paisa', kind: 'int' },
      { prop: 'walletId', sqlCol: 'wallet_id', kind: 'text' },
      { prop: 'targetWalletId', sqlCol: 'target_wallet_id', kind: 'text' },
      { prop: 'linkedParentTransactionId', sqlCol: 'linked_parent_transaction_id', kind: 'text' },
      { prop: 'subCategoryId', sqlCol: 'sub_category_id', kind: 'text' },
      { prop: 'isSplit', sqlCol: 'is_split', kind: 'bool' },
      { prop: 'necessity', sqlCol: 'necessity', kind: 'text' },
      { prop: 'tags', sqlCol: 'tags', kind: 'json' },
      { prop: 'note', sqlCol: 'note', kind: 'text' },
      { prop: 'tuitionStudentId', sqlCol: 'tuition_student_id', kind: 'text' },
      { prop: 'recurringRuleId', sqlCol: 'recurring_rule_id', kind: 'text' },
      { prop: 'recurringCycleKey', sqlCol: 'recurring_cycle_key', kind: 'text' },
      { prop: 'sourceDebtEntryId', sqlCol: 'source_debt_entry_id', kind: 'text' },
    ],
    (record) => {
      const ruleId = record['recurringRuleId'];
      const cycleKey = record['recurringCycleKey'];
      if (typeof ruleId !== 'string' || typeof cycleKey !== 'string') {
        return null;
      }
      return {
        whereCols: ['recurring_rule_id', 'recurring_cycle_key'],
        values: [ruleId, cycleKey],
        keyString: `transactions:${makeUniquePairKey(ruleId, cycleKey)}`,
      };
    },
  ),
  transactionSplits: buildTableMeta('transactionSplits', 'transaction_splits', [
    { prop: 'transactionId', sqlCol: 'transaction_id', kind: 'text' },
    { prop: 'subCategoryId', sqlCol: 'sub_category_id', kind: 'text' },
    { prop: 'amountPaisa', sqlCol: 'amount_paisa', kind: 'int' },
    { prop: 'necessity', sqlCol: 'necessity', kind: 'text' },
    { prop: 'tags', sqlCol: 'tags', kind: 'json' },
    { prop: 'note', sqlCol: 'note', kind: 'text' },
  ]),
  quickTemplates: buildTableMeta('quickTemplates', 'quick_templates', [
    { prop: 'title', sqlCol: 'title', kind: 'text' },
    { prop: 'kind', sqlCol: 'kind', kind: 'text' },
    { prop: 'amountPaisa', sqlCol: 'amount_paisa', kind: 'int' },
    { prop: 'subCategoryId', sqlCol: 'sub_category_id', kind: 'text' },
    { prop: 'walletId', sqlCol: 'wallet_id', kind: 'text' },
    { prop: 'necessity', sqlCol: 'necessity', kind: 'text' },
    { prop: 'tags', sqlCol: 'tags', kind: 'json' },
    { prop: 'note', sqlCol: 'note', kind: 'text' },
    { prop: 'sortOrder', sqlCol: 'sort_order', kind: 'int' },
  ]),
  recurringOccurrences: buildTableMeta(
    'recurringOccurrences',
    'recurring_occurrences',
    [
      { prop: 'ruleId', sqlCol: 'rule_id', kind: 'text' },
      { prop: 'cycleKey', sqlCol: 'cycle_key', kind: 'text' },
      { prop: 'scheduledDate', sqlCol: 'scheduled_date', kind: 'text' },
      { prop: 'status', sqlCol: 'status', kind: 'text' },
      { prop: 'actualAmountPaisa', sqlCol: 'actual_amount_paisa', kind: 'int' },
      { prop: 'linkedTransactionId', sqlCol: 'linked_transaction_id', kind: 'text' },
    ],
    (record) => {
      const ruleId = record['ruleId'];
      const cycleKey = record['cycleKey'];
      if (typeof ruleId !== 'string' || typeof cycleKey !== 'string') {
        return null;
      }
      return {
        whereCols: ['rule_id', 'cycle_key'],
        values: [ruleId, cycleKey],
        keyString: `recurringOccurrences:${makeUniquePairKey(ruleId, cycleKey)}`,
      };
    },
  ),
  debtEntries: buildTableMeta('debtEntries', 'debt_entries', [
    { prop: 'contactId', sqlCol: 'contact_id', kind: 'text' },
    { prop: 'eventType', sqlCol: 'event_type', kind: 'text' },
    { prop: 'amountPaisa', sqlCol: 'amount_paisa', kind: 'int' },
    { prop: 'date', sqlCol: 'date', kind: 'text' },
    { prop: 'walletId', sqlCol: 'wallet_id', kind: 'text' },
    { prop: 'linkedTransactionId', sqlCol: 'linked_transaction_id', kind: 'text' },
    { prop: 'countsTowardMonthlySavings', sqlCol: 'counts_toward_monthly_savings', kind: 'bool' },
    { prop: 'note', sqlCol: 'note', kind: 'text' },
  ]),
  categoryReallocations: buildTableMeta('categoryReallocations', 'category_reallocations', [
    { prop: 'monthKey', sqlCol: 'month_key', kind: 'text' },
    { prop: 'fromSubCategoryId', sqlCol: 'from_sub_category_id', kind: 'text' },
    { prop: 'toSubCategoryId', sqlCol: 'to_sub_category_id', kind: 'text' },
    { prop: 'amountPaisa', sqlCol: 'amount_paisa', kind: 'int' },
    { prop: 'note', sqlCol: 'note', kind: 'text' },
  ]),
};

export function serializeRecordParams(
  meta: TableSyncMeta,
  record: Record<string, unknown>,
): Array<string | number | null> {
  return meta.columns.map((col) => {
    const raw = record[col.prop];
    if (raw === null || raw === undefined) {
      return null;
    }
    switch (col.kind) {
      case 'bool':
        return raw === true ? 1 : 0;
      case 'json':
        return JSON.stringify(raw);
      case 'int':
        return typeof raw === 'number' ? raw : Number(raw);
      case 'text':
        if (typeof raw === 'string') {
          return raw;
        }
        if (typeof raw === 'number' || typeof raw === 'boolean') {
          return String(raw);
        }
        throw new Error(`Expected text-compatible value for ${meta.sqlTable}.${col.sqlCol}.`);
    }
  });
}

export function deserializeSqlRow(
  meta: TableSyncMeta,
  sqlRow: Record<string, unknown>,
): SyncPushRecord {
  const out: Record<string, unknown> = {};
  for (const col of meta.columns) {
    const raw = sqlRow[col.sqlCol];
    if (raw === null || raw === undefined) {
      out[col.prop] = null;
      continue;
    }
    switch (col.kind) {
      case 'bool':
        out[col.prop] = raw === 1 || raw === true;
        break;
      case 'json':
        out[col.prop] = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw;
        break;
      case 'int':
        out[col.prop] = typeof raw === 'number' ? raw : Number(raw);
        break;
      case 'text':
        if (typeof raw === 'string') {
          out[col.prop] = raw;
        } else if (typeof raw === 'number' || typeof raw === 'boolean') {
          out[col.prop] = String(raw);
        } else {
          throw new Error(`Expected text-compatible SQL value for ${meta.sqlTable}.${col.sqlCol}.`);
        }
        break;
    }
  }
  const syncSeqRaw = sqlRow['sync_seq'];
  out['syncSeq'] = typeof syncSeqRaw === 'number' ? syncSeqRaw : Number(syncSeqRaw ?? 0);

  return { table: meta.entity, record: out } as SyncPushRecord;
}

export async function readCurrentSyncSeq(db: D1Database): Promise<number> {
  const row = await db
    .prepare('SELECT current_seq FROM sync_state WHERE id = 1')
    .first<{ current_seq: number }>();
  if (row === null) {
    throw new Error('sync_state singleton row (id = 1) is missing. Run D1 migrations.');
  }
  return row.current_seq;
}

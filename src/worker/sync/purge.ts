import type { SyncEntityName } from '../../shared/constants';
import {
  SYNC_MAX_PURGE_ITEMS,
  SYNC_PURGE_RETENTION_DAYS,
  type SyncPurgeItemRef,
  type SyncPurgeItemsResponse,
  type SyncPurgeResponse,
} from '../../shared/sync';

const MS_PER_DAY = 86_400_000;
const MAX_REPEAT_PURGE_PASSES = 10;

interface PurgeStepSpec {
  readonly entity: SyncEntityName;
  readonly tableSql: string;
  readonly extraGuardSql: string;
  readonly repeatable?: boolean;
}

/**
 * Shared child-before-parent FK-safe DELETE specs used by both:
 * - `handleSyncPurge` (>30-day automatic/manual retention cleanup)
 * - `handleSyncPurgeItems` (explicit manual permanent delete of already soft-deleted Trash rows)
 */
const PURGE_STEP_SPECS: readonly PurgeStepSpec[] = [
  {
    entity: 'categoryReallocations',
    tableSql: 'category_reallocations',
    extraGuardSql: '',
  },
  {
    entity: 'debtEntries',
    tableSql: 'debt_entries',
    extraGuardSql: '',
  },
  {
    entity: 'recurringOccurrences',
    tableSql: 'recurring_occurrences',
    extraGuardSql: '',
  },
  {
    entity: 'quickTemplates',
    tableSql: 'quick_templates',
    extraGuardSql: '',
  },
  {
    entity: 'transactionSplits',
    tableSql: 'transaction_splits',
    extraGuardSql: '',
  },
  {
    entity: 'transactions',
    tableSql: 'transactions',
    repeatable: true,
    extraGuardSql:
      'AND NOT EXISTS (SELECT 1 FROM transactions child WHERE child.linked_parent_transaction_id = transactions.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = transactions.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM recurring_occurrences r WHERE r.linked_transaction_id = transactions.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM debt_entries d WHERE d.linked_transaction_id = transactions.id)',
  },
  {
    entity: 'recurringRules',
    tableSql: 'recurring_rules',
    extraGuardSql:
      'AND NOT EXISTS (SELECT 1 FROM recurring_occurrences r WHERE r.rule_id = recurring_rules.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.recurring_rule_id = recurring_rules.id)',
  },
  {
    entity: 'monthlyGoals',
    tableSql: 'monthly_goals',
    extraGuardSql: '',
  },
  {
    entity: 'savingsGoals',
    tableSql: 'savings_goals',
    extraGuardSql: '',
  },
  {
    entity: 'tuitionStudents',
    tableSql: 'tuition_students',
    extraGuardSql:
      'AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.tuition_student_id = tuition_students.id)',
  },
  {
    entity: 'contacts',
    tableSql: 'contacts',
    extraGuardSql: 'AND NOT EXISTS (SELECT 1 FROM debt_entries d WHERE d.contact_id = contacts.id)',
  },
  {
    entity: 'wallets',
    tableSql: 'wallets',
    extraGuardSql:
      'AND NOT EXISTS (SELECT 1 FROM tuition_students ts WHERE ts.default_wallet_id = wallets.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM recurring_rules rr WHERE rr.default_wallet_id = wallets.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.wallet_id = wallets.id OR t.target_wallet_id = wallets.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM quick_templates qt WHERE qt.wallet_id = wallets.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM debt_entries de WHERE de.wallet_id = wallets.id)',
  },
  {
    entity: 'categories',
    tableSql: 'categories',
    repeatable: true,
    extraGuardSql:
      'AND NOT EXISTS (SELECT 1 FROM categories child WHERE child.parent_id = categories.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM recurring_rules rr WHERE rr.sub_category_id = categories.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.sub_category_id = categories.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.sub_category_id = categories.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM quick_templates qt WHERE qt.sub_category_id = categories.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM category_reallocations cr WHERE cr.from_sub_category_id = categories.id OR cr.to_sub_category_id = categories.id)',
  },
  {
    entity: 'appPreferences',
    tableSql: 'app_preferences',
    extraGuardSql: '',
  },
];

function makePlaceholders(count: number, startIndex: number): string {
  const parts: string[] = [];
  for (let i = 0; i < count; i += 1) {
    parts.push(`?${String(startIndex + i)}`);
  }
  return parts.join(', ');
}

export async function handleSyncPurge(
  db: D1Database,
  retentionDaysInput: number | undefined,
  now: Date,
): Promise<SyncPurgeResponse> {
  const retentionDays = retentionDaysInput ?? SYNC_PURGE_RETENTION_DAYS;
  if (retentionDays < SYNC_PURGE_RETENTION_DAYS) {
    throw new Error(`Retention must be at least ${String(SYNC_PURGE_RETENTION_DAYS)} days.`);
  }
  const serverTime = now.toISOString();
  const cutoffIso = new Date(now.getTime() - retentionDays * MS_PER_DAY).toISOString();

  const purgedByTable: Record<string, number> = {};
  let purgedTotal = 0;

  for (const step of PURGE_STEP_SPECS) {
    // Break the mutual debt_entries <-> debt_movement transactions cycle safely:
    // Allow purging an expired debt_entry when its linked transaction is also expired
    // (or missing), while keeping it whenever a referencing transaction is active or <30d.
    const guardSql =
      step.entity === 'debtEntries'
        ? 'AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.source_debt_entry_id = debt_entries.id ' +
          'AND NOT (t.deleted_at IS NOT NULL AND t.deleted_at <= ?1))'
        : step.extraGuardSql;
    const sql =
      `DELETE FROM ${step.tableSql} WHERE deleted_at IS NOT NULL AND deleted_at <= ?1` +
      (guardSql.length > 0 ? ` ${guardSql}` : '');

    let entityDeleted = 0;
    const maxPasses = step.repeatable === true ? MAX_REPEAT_PURGE_PASSES : 1;
    for (let pass = 0; pass < maxPasses; pass += 1) {
      const result = await db.prepare(sql).bind(cutoffIso).run();
      const changes = result.meta.changes;
      entityDeleted += changes;
      if (changes === 0) {
        break;
      }
    }
    if (entityDeleted > 0) {
      purgedByTable[step.entity] = entityDeleted;
      purgedTotal += entityDeleted;
    }
  }

  return {
    serverTime,
    cutoffIso,
    retentionDays,
    purgedTotal,
    purgedByTable,
  };
}

/**
 * Permanently deletes explicitly requested rows strictly when `deleted_at IS NOT NULL`
 * on D1, executing child-before-parent with `NOT EXISTS` FK guards and safe mutual
 * `debt_entries <-> debt_movement` cycle breaking. Active rows are never touched.
 */
export async function handleSyncPurgeItems(
  db: D1Database,
  items: readonly SyncPurgeItemRef[],
  now: Date,
): Promise<SyncPurgeItemsResponse> {
  if (items.length > SYNC_MAX_PURGE_ITEMS) {
    throw new Error(`At most ${String(SYNC_MAX_PURGE_ITEMS)} items may be purged per request.`);
  }
  const serverTime = now.toISOString();
  const idsByEntity = new Map<SyncEntityName, string[]>();
  const seenByEntity = new Map<SyncEntityName, Set<string>>();

  for (const item of items) {
    let seen = seenByEntity.get(item.table);
    if (seen === undefined) {
      seen = new Set<string>();
      seenByEntity.set(item.table, seen);
    }
    if (seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    const list = idsByEntity.get(item.table);
    if (list !== undefined) {
      list.push(item.id);
    } else {
      idsByEntity.set(item.table, [item.id]);
    }
  }

  const selectedTxIds = idsByEntity.get('transactions') ?? [];
  const purgedByTable: Record<string, number> = {};
  let purgedTotal = 0;

  for (const step of PURGE_STEP_SPECS) {
    const ids = idsByEntity.get(step.entity);
    if (ids === undefined || ids.length === 0) {
      continue;
    }

    const idPlaceholders = makePlaceholders(ids.length, 1);
    let guardSql = step.extraGuardSql;
    let params: string[] = [...ids];

    if (step.entity === 'debtEntries') {
      if (selectedTxIds.length > 0) {
        const txPlaceholders = makePlaceholders(selectedTxIds.length, ids.length + 1);
        guardSql =
          'AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.source_debt_entry_id = debt_entries.id ' +
          `AND NOT (t.deleted_at IS NOT NULL AND t.id IN (${txPlaceholders})))`;
        params = [...ids, ...selectedTxIds];
      } else {
        guardSql =
          'AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.source_debt_entry_id = debt_entries.id)';
      }
    }

    const sql =
      `DELETE FROM ${step.tableSql} WHERE deleted_at IS NOT NULL AND id IN (${idPlaceholders})` +
      (guardSql.length > 0 ? ` ${guardSql}` : '');

    let entityDeleted = 0;
    const maxPasses = step.repeatable === true ? MAX_REPEAT_PURGE_PASSES : 1;
    for (let pass = 0; pass < maxPasses; pass += 1) {
      const result = await db
        .prepare(sql)
        .bind(...params)
        .run();
      const changes = result.meta.changes;
      entityDeleted += changes;
      if (changes === 0) {
        break;
      }
    }
    if (entityDeleted > 0) {
      purgedByTable[step.entity] = entityDeleted;
      purgedTotal += entityDeleted;
    }
  }

  return {
    serverTime,
    purgedTotal,
    purgedByTable,
  };
}

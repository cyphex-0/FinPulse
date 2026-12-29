import type { SyncEntityName } from '../../shared/constants';
import { SYNC_PURGE_RETENTION_DAYS, type SyncPurgeResponse } from '../../shared/sync';

const MS_PER_DAY = 86_400_000;
const MAX_REPEAT_PURGE_PASSES = 10;

interface PurgeStep {
  readonly entity: SyncEntityName;
  readonly sql: string;
  readonly repeatable?: boolean;
}

/**
 * Child-before-parent 30-day soft-delete hard-purge sequence.
 * Every parent DELETE carries `NOT EXISTS` FK guards so active or `< 30d` child rows
 * are never orphaned and SQLite FK constraints never throw.
 */
const PURGE_STEPS: readonly PurgeStep[] = [
  {
    entity: 'categoryReallocations',
    sql: 'DELETE FROM category_reallocations WHERE deleted_at IS NOT NULL AND deleted_at <= ?1',
  },
  {
    entity: 'debtEntries',
    // Break the mutual debt_entries <-> debt_movement transactions cycle safely:
    // Allow purging an expired debt_entry when its linked transaction is also expired
    // (or missing), while keeping it whenever a referencing transaction is active or <30d.
    sql:
      'DELETE FROM debt_entries WHERE deleted_at IS NOT NULL AND deleted_at <= ?1 ' +
      'AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.source_debt_entry_id = debt_entries.id ' +
      'AND NOT (t.deleted_at IS NOT NULL AND t.deleted_at <= ?1))',
  },
  {
    entity: 'recurringOccurrences',
    sql: 'DELETE FROM recurring_occurrences WHERE deleted_at IS NOT NULL AND deleted_at <= ?1',
  },
  {
    entity: 'quickTemplates',
    sql: 'DELETE FROM quick_templates WHERE deleted_at IS NOT NULL AND deleted_at <= ?1',
  },
  {
    entity: 'transactionSplits',
    sql: 'DELETE FROM transaction_splits WHERE deleted_at IS NOT NULL AND deleted_at <= ?1',
  },
  {
    entity: 'transactions',
    repeatable: true,
    sql:
      'DELETE FROM transactions WHERE deleted_at IS NOT NULL AND deleted_at <= ?1 ' +
      'AND NOT EXISTS (SELECT 1 FROM transactions child WHERE child.linked_parent_transaction_id = transactions.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = transactions.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM recurring_occurrences r WHERE r.linked_transaction_id = transactions.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM debt_entries d WHERE d.linked_transaction_id = transactions.id)',
  },
  {
    entity: 'recurringRules',
    sql:
      'DELETE FROM recurring_rules WHERE deleted_at IS NOT NULL AND deleted_at <= ?1 ' +
      'AND NOT EXISTS (SELECT 1 FROM recurring_occurrences r WHERE r.rule_id = recurring_rules.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.recurring_rule_id = recurring_rules.id)',
  },
  {
    entity: 'monthlyGoals',
    sql: 'DELETE FROM monthly_goals WHERE deleted_at IS NOT NULL AND deleted_at <= ?1',
  },
  {
    entity: 'savingsGoals',
    sql: 'DELETE FROM savings_goals WHERE deleted_at IS NOT NULL AND deleted_at <= ?1',
  },
  {
    entity: 'tuitionStudents',
    sql:
      'DELETE FROM tuition_students WHERE deleted_at IS NOT NULL AND deleted_at <= ?1 ' +
      'AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.tuition_student_id = tuition_students.id)',
  },
  {
    entity: 'contacts',
    sql:
      'DELETE FROM contacts WHERE deleted_at IS NOT NULL AND deleted_at <= ?1 ' +
      'AND NOT EXISTS (SELECT 1 FROM debt_entries d WHERE d.contact_id = contacts.id)',
  },
  {
    entity: 'wallets',
    sql:
      'DELETE FROM wallets WHERE deleted_at IS NOT NULL AND deleted_at <= ?1 ' +
      'AND NOT EXISTS (SELECT 1 FROM tuition_students ts WHERE ts.default_wallet_id = wallets.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM recurring_rules rr WHERE rr.default_wallet_id = wallets.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.wallet_id = wallets.id OR t.target_wallet_id = wallets.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM quick_templates qt WHERE qt.wallet_id = wallets.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM debt_entries de WHERE de.wallet_id = wallets.id)',
  },
  {
    entity: 'categories',
    repeatable: true,
    sql:
      'DELETE FROM categories WHERE deleted_at IS NOT NULL AND deleted_at <= ?1 ' +
      'AND NOT EXISTS (SELECT 1 FROM categories child WHERE child.parent_id = categories.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM recurring_rules rr WHERE rr.sub_category_id = categories.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.sub_category_id = categories.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.sub_category_id = categories.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM quick_templates qt WHERE qt.sub_category_id = categories.id) ' +
      'AND NOT EXISTS (SELECT 1 FROM category_reallocations cr WHERE cr.from_sub_category_id = categories.id OR cr.to_sub_category_id = categories.id)',
  },
  {
    entity: 'appPreferences',
    sql: 'DELETE FROM app_preferences WHERE deleted_at IS NOT NULL AND deleted_at <= ?1',
  },
];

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

  for (const step of PURGE_STEPS) {
    let entityDeleted = 0;
    const maxPasses = step.repeatable === true ? MAX_REPEAT_PURGE_PASSES : 1;
    for (let pass = 0; pass < maxPasses; pass += 1) {
      const result = await db.prepare(step.sql).bind(cutoffIso).run();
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

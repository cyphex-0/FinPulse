import { z } from 'zod';
import { SYNC_ENTITY_ORDER, type SyncEntityName } from './constants';
import {
  appPreferencesSchema,
  categoryReallocationSchema,
  categorySchema,
  contactSchema,
  debtEntrySchema,
  entityIdSchema,
  isoUtcSchema,
  monthlyGoalSchema,
  quickTemplateSchema,
  recurringOccurrenceSchema,
  recurringRuleSchema,
  savingsGoalSchema,
  transactionSchema,
  transactionSplitSchema,
  tuitionStudentSchema,
  walletSchema,
  type AppPreferences,
  type Category,
  type CategoryReallocation,
  type Contact,
  type DebtEntry,
  type MonthlyGoal,
  type QuickTemplate,
  type RecurringOccurrence,
  type RecurringRule,
  type SavingsGoal,
  type Transaction,
  type TransactionSplit,
  type TuitionStudent,
  type Wallet,
} from './schema';

/**
 * Locked safe D1 `db.batch()` statement cap from Phase 0 benchmark (`progress.md`).
 * Each push batch reserves 1 statement for bumping `sync_state` (id = 1) and up to
 * 49 statements for conditional LWW upserts.
 */
export const SYNC_BATCH_MAX_STATEMENTS = 50 as const;
export const SYNC_BATCH_MAX_RECORDS_PER_CHUNK = 49 as const;
export const SYNC_MAX_HTTP_PUSH_RECORDS = 196 as const; // 4 chunks * 49 records
export const SYNC_MAX_FUTURE_SKEW_MS = 5 * 60 * 1000; // +5 minutes
export const SYNC_DEFAULT_PULL_PAGE_SIZE = 100 as const;
export const SYNC_MAX_PULL_PAGE_SIZE = 500 as const;
export const SYNC_PURGE_RETENTION_DAYS = 30 as const;
export const SYNC_MAX_PURGE_ITEMS = 80 as const; // Stays safely under D1 100 bound-param cap
export const SYNC_DEBOUNCE_MS = 2000 as const;

export const SYNC_REVERSE_ENTITY_ORDER: readonly SyncEntityName[] = [
  ...SYNC_ENTITY_ORDER,
].reverse();

export interface SyncEntityMap {
  appPreferences: AppPreferences;
  categories: Category;
  wallets: Wallet;
  contacts: Contact;
  tuitionStudents: TuitionStudent;
  savingsGoals: SavingsGoal;
  monthlyGoals: MonthlyGoal;
  recurringRules: RecurringRule;
  transactions: Transaction;
  transactionSplits: TransactionSplit;
  quickTemplates: QuickTemplate;
  recurringOccurrences: RecurringOccurrence;
  debtEntries: DebtEntry;
  categoryReallocations: CategoryReallocation;
}

export const SYNC_ENTITY_SCHEMAS: { [K in SyncEntityName]: z.ZodType<SyncEntityMap[K]> } = {
  appPreferences: appPreferencesSchema,
  categories: categorySchema,
  wallets: walletSchema,
  contacts: contactSchema,
  tuitionStudents: tuitionStudentSchema,
  savingsGoals: savingsGoalSchema,
  monthlyGoals: monthlyGoalSchema,
  recurringRules: recurringRuleSchema,
  transactions: transactionSchema,
  transactionSplits: transactionSplitSchema,
  quickTemplates: quickTemplateSchema,
  recurringOccurrences: recurringOccurrenceSchema,
  debtEntries: debtEntrySchema,
  categoryReallocations: categoryReallocationSchema,
};

export const syncEntityNameSchema = z.enum(SYNC_ENTITY_ORDER);

export const syncPushRecordSchema = z.discriminatedUnion('table', [
  z.object({ table: z.literal('appPreferences'), record: appPreferencesSchema }),
  z.object({ table: z.literal('categories'), record: categorySchema }),
  z.object({ table: z.literal('wallets'), record: walletSchema }),
  z.object({ table: z.literal('contacts'), record: contactSchema }),
  z.object({ table: z.literal('tuitionStudents'), record: tuitionStudentSchema }),
  z.object({ table: z.literal('savingsGoals'), record: savingsGoalSchema }),
  z.object({ table: z.literal('monthlyGoals'), record: monthlyGoalSchema }),
  z.object({ table: z.literal('recurringRules'), record: recurringRuleSchema }),
  z.object({ table: z.literal('transactions'), record: transactionSchema }),
  z.object({ table: z.literal('transactionSplits'), record: transactionSplitSchema }),
  z.object({ table: z.literal('quickTemplates'), record: quickTemplateSchema }),
  z.object({ table: z.literal('recurringOccurrences'), record: recurringOccurrenceSchema }),
  z.object({ table: z.literal('debtEntries'), record: debtEntrySchema }),
  z.object({ table: z.literal('categoryReallocations'), record: categoryReallocationSchema }),
]);
export type SyncPushRecord = z.infer<typeof syncPushRecordSchema>;

export const syncPushRequestSchema = z.object({
  records: z.array(syncPushRecordSchema).max(SYNC_MAX_HTTP_PUSH_RECORDS),
});
export type SyncPushRequest = z.infer<typeof syncPushRequestSchema>;

export const syncPushRejectReasonSchema = z.enum([
  'fk_missing',
  'category_depth_exceeded',
  'cycle_detected',
  'db_constraint_error',
]);
export type SyncPushRejectReason = z.infer<typeof syncPushRejectReasonSchema>;

export const syncPushOutcomeSchema = z.discriminatedUnion('status', [
  z.object({
    table: syncEntityNameSchema,
    id: entityIdSchema,
    status: z.literal('accepted'),
    syncSeq: z.number().int().nonnegative(),
    appliedCreatedAt: isoUtcSchema,
    appliedUpdatedAt: isoUtcSchema,
    appliedDeletedAt: isoUtcSchema.nullable(),
    wasClockClamped: z.boolean(),
  }),
  z.object({
    table: syncEntityNameSchema,
    id: entityIdSchema,
    status: z.literal('stale_conflict'),
    canonicalRecord: syncPushRecordSchema,
  }),
  z.object({
    table: syncEntityNameSchema,
    id: entityIdSchema,
    status: z.literal('unique_conflict'),
    canonicalRecord: syncPushRecordSchema,
  }),
  z.object({
    table: syncEntityNameSchema,
    id: entityIdSchema,
    status: z.literal('rejected'),
    reason: syncPushRejectReasonSchema,
    message: z.string(),
  }),
]);
export type SyncPushOutcome = z.infer<typeof syncPushOutcomeSchema>;

export const syncPushResponseSchema = z.object({
  serverTime: isoUtcSchema,
  currentSeq: z.number().int().nonnegative(),
  results: z.array(syncPushOutcomeSchema),
});
export type SyncPushResponse = z.infer<typeof syncPushResponseSchema>;

export const syncPullTokenSchema = z
  .object({
    fromSeq: z.number().int().nonnegative(),
    snapshotSeq: z.number().int().nonnegative(),
    tableIndex: z
      .number()
      .int()
      .min(0)
      .max(SYNC_ENTITY_ORDER.length - 1),
    lastSeq: z.number().int().nonnegative(),
    lastId: entityIdSchema,
  })
  .superRefine((token, ctx) => {
    if (token.fromSeq > token.snapshotSeq) {
      ctx.addIssue({
        code: 'custom',
        message: 'Token fromSeq cannot exceed snapshotSeq.',
        path: ['fromSeq'],
      });
    }
    if (token.lastSeq > token.snapshotSeq) {
      ctx.addIssue({
        code: 'custom',
        message: 'Token lastSeq cannot exceed snapshotSeq.',
        path: ['lastSeq'],
      });
    }
    if (token.lastSeq < token.fromSeq) {
      ctx.addIssue({
        code: 'custom',
        message: 'Token lastSeq cannot be less than fromSeq.',
        path: ['lastSeq'],
      });
    }
  });
export type SyncPullToken = z.infer<typeof syncPullTokenSchema>;

const nonNegIntStringSchema = z
  .string()
  .regex(/^\d+$/, { error: 'Expected a non-negative integer.' })
  .transform((raw) => Number(raw))
  .refine((val) => Number.isSafeInteger(val) && val >= 0, {
    error: 'Expected a safe non-negative integer.',
  });

export const syncPullQuerySchema = z.object({
  sinceSeq: nonNegIntStringSchema.optional(),
  token: z.string().min(1).max(512).optional(),
  limit: nonNegIntStringSchema
    .refine((val) => val >= 1 && val <= SYNC_MAX_PULL_PAGE_SIZE, {
      error: `limit must be between 1 and ${String(SYNC_MAX_PULL_PAGE_SIZE)}.`,
    })
    .optional(),
});
export type SyncPullQuery = z.infer<typeof syncPullQuerySchema>;

export const syncPullResponseSchema = z.object({
  serverTime: isoUtcSchema,
  snapshotSeq: z.number().int().nonnegative(),
  resetRequired: z.boolean(),
  hasMore: z.boolean(),
  nextToken: z.string().nullable(),
  changes: z.array(syncPushRecordSchema),
});
export type SyncPullResponse = z.infer<typeof syncPullResponseSchema>;

export const syncPurgeRequestSchema = z.object({
  retentionDays: z.number().int().min(SYNC_PURGE_RETENTION_DAYS).max(3650).optional(),
});
export type SyncPurgeRequest = z.infer<typeof syncPurgeRequestSchema>;

export const syncPurgeResponseSchema = z.object({
  serverTime: isoUtcSchema,
  cutoffIso: isoUtcSchema,
  retentionDays: z.number().int().min(SYNC_PURGE_RETENTION_DAYS),
  purgedTotal: z.number().int().nonnegative(),
  purgedByTable: z.record(z.string(), z.number().int().nonnegative()),
});
export type SyncPurgeResponse = z.infer<typeof syncPurgeResponseSchema>;

export const syncPurgeItemRefSchema = z.object({
  table: syncEntityNameSchema,
  id: entityIdSchema,
});
export type SyncPurgeItemRef = z.infer<typeof syncPurgeItemRefSchema>;

export const syncPurgeItemsRequestSchema = z.object({
  items: z.array(syncPurgeItemRefSchema).min(1).max(SYNC_MAX_PURGE_ITEMS),
});
export type SyncPurgeItemsRequest = z.infer<typeof syncPurgeItemsRequestSchema>;

export const syncPurgeItemsResponseSchema = z.object({
  serverTime: isoUtcSchema,
  purgedTotal: z.number().int().nonnegative(),
  purgedByTable: z.record(z.string(), z.number().int().nonnegative()),
});
export type SyncPurgeItemsResponse = z.infer<typeof syncPurgeItemsResponseSchema>;

/**
 * Normalizes any valid ISO-8601 UTC string to fixed 24-char millisecond precision
 * (`YYYY-MM-DDTHH:mm:ss.sssZ`) so ASCII comparison strictly equals chronological order.
 */
export function normalizeUtcIso(iso: string): string {
  const parsedMs = Date.parse(iso);
  if (Number.isNaN(parsedMs)) {
    throw new Error(`Invalid ISO timestamp: "${iso}".`);
  }
  return new Date(parsedMs).toISOString();
}

/**
 * Guards against devices with clocks set far in the future (beyond +5 min skew).
 */
export function clampFutureTimestamp(
  iso: string,
  nowMs: number,
  maxSkewMs: number = SYNC_MAX_FUTURE_SKEW_MS,
): { value: string; clamped: boolean } {
  const parsedMs = Date.parse(iso);
  if (Number.isNaN(parsedMs)) {
    throw new Error(`Invalid ISO timestamp: "${iso}".`);
  }
  if (parsedMs > nowMs + maxSkewMs) {
    return { value: new Date(nowMs).toISOString(), clamped: true };
  }
  return { value: new Date(parsedMs).toISOString(), clamped: false };
}

function compareAscii(a: string, b: string): -1 | 0 | 1 {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

/**
 * Deterministic Last-Write-Wins comparison:
 * Returns `1` if `a` beats `b`, `-1` if `b` beats `a`, `0` if identical.
 */
export function compareLww(
  a: { updatedAt: string; deviceId: string },
  b: { updatedAt: string; deviceId: string },
): -1 | 0 | 1 {
  const timeCmp = compareAscii(normalizeUtcIso(a.updatedAt), normalizeUtcIso(b.updatedAt));
  if (timeCmp !== 0) {
    return timeCmp;
  }
  return compareAscii(a.deviceId, b.deviceId);
}

/**
 * Sorts records referencing themselves within the same table (`categories.parentId`
 * and `transactions.linkedParentTransactionId`) so parents always precede children.
 * Any cyclic items are separated into `cycles` rather than hanging or inverting FKs.
 */
function sortSelfReferencing<T extends { record: { id: string } }>(
  items: readonly T[],
  getParentId: (item: T) => string | null,
): { sorted: T[]; cycles: T[] } {
  const byId = new Map<string, T>();
  for (const item of items) {
    byId.set(item.record.id, item);
  }

  const state = new Map<string, 'visiting' | 'visited' | 'cycle'>();
  const sorted: T[] = [];
  const cycles: T[] = [];

  const visit = (item: T): boolean => {
    const id = item.record.id;
    const current = state.get(id);
    if (current === 'visited') {
      return true;
    }
    if (current === 'cycle') {
      return false;
    }
    if (current === 'visiting') {
      state.set(id, 'cycle');
      return false;
    }

    state.set(id, 'visiting');
    const parentId = getParentId(item);
    if (parentId !== null) {
      if (parentId === id) {
        state.set(id, 'cycle');
        cycles.push(item);
        return false;
      }
      const parent = byId.get(parentId);
      if (parent !== undefined && !visit(parent)) {
        state.set(id, 'cycle');
        cycles.push(item);
        return false;
      }
    }

    state.set(id, 'visited');
    sorted.push(item);
    return true;
  };

  for (const item of items) {
    if (state.get(item.record.id) === undefined) {
      visit(item);
    }
  }

  return { sorted, cycles };
}

/**
 * Shared parent-before-child topological sort used on BOTH:
 * - Client `listDirtyEntries()` BEFORE slicing into `<= 49`-record chunks (so a bulk
 *   push or Phase 11 Full Replace never splits a parent/child pair across chunks backward).
 * - Server `handleSyncPush()` before building D1 `db.batch()` statements.
 */
export function sortPushRecordsTopologically<
  T extends { table: SyncEntityName; record: { id: string } },
>(items: readonly T[]): { sorted: T[]; cycles: T[] } {
  const buckets = new Map<SyncEntityName, T[]>();
  for (const name of SYNC_ENTITY_ORDER) {
    buckets.set(name, []);
  }
  for (const item of items) {
    buckets.get(item.table)?.push(item);
  }

  const resolveParent = (item: T): string | null => {
    if (item.table === 'categories' && 'parentId' in item.record) {
      const val = item.record.parentId;
      return typeof val === 'string' ? val : null;
    }
    if (item.table === 'transactions' && 'linkedParentTransactionId' in item.record) {
      const val = item.record.linkedParentTransactionId;
      return typeof val === 'string' ? val : null;
    }
    return null;
  };

  const sorted: T[] = [];
  const cycles: T[] = [];

  for (const table of SYNC_ENTITY_ORDER) {
    const group = buckets.get(table) ?? [];
    if (group.length === 0) {
      continue;
    }
    if (table === 'categories' || table === 'transactions') {
      const ordered = sortSelfReferencing(group, resolveParent);
      sorted.push(...ordered.sorted);
      cycles.push(...ordered.cycles);
    } else {
      sorted.push(...group);
    }
  }

  return { sorted, cycles };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9\-_]+$/.test(input)) {
    return null;
  }
  const padded = input
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function encodePullToken(token: SyncPullToken): string {
  const json = JSON.stringify(token);
  return bytesToBase64Url(new TextEncoder().encode(json));
}

export function decodePullToken(raw: string): SyncPullToken | null {
  const bytes = base64UrlToBytes(raw);
  if (bytes === null) {
    return null;
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  const result = syncPullTokenSchema.safeParse(parsedJson);
  return result.success ? result.data : null;
}

export type SyncErrorKind = 'network' | 'auth_expired' | 'server' | 'rejected' | null;

export interface SyncBootstrapState {
  completed: boolean;
  isBootstrapping: boolean;
  fetchedCount: number;
  currentTable: SyncEntityName | null;
}

export interface SyncBadgeSnapshot {
  status: 'synced' | 'syncing' | 'offline' | 'error';
  pendingCount: number;
  labelOverride?: string;
  detailText: string;
  isOnline: boolean;
  isSyncing: boolean;
  isDebouncing: boolean;
  authPaused: boolean;
  lastSyncedAt: string | null;
  lastSyncedSeq: number;
  errorKind: SyncErrorKind;
  errorMessage: string | null;
  rejectedCount: number;
  bootstrap: SyncBootstrapState;
}

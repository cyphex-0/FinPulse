import { z } from 'zod';
import { syncEntityNameSchema, syncPushRecordSchema, type SyncPushRecord } from '../../shared/sync';
import { entityIdSchema } from '../../shared/schema';
import type { FinPulseDatabase } from '../db';
import type { SyncedRecordRef } from '../sync/outbox';
import { LOCAL_STATE_KEYS } from './local-state';

export const pendingCloudPurgeItemSchema = z.object({
  table: syncEntityNameSchema,
  id: entityIdSchema,
  tombstone: syncPushRecordSchema.optional(),
});
export type PendingCloudPurgeItem = z.infer<typeof pendingCloudPurgeItemSchema>;

const pendingCloudPurgeListSchema = z.array(pendingCloudPurgeItemSchema);

export function parsePendingCloudPurgeQueue(raw: unknown): PendingCloudPurgeItem[] {
  const parsed = pendingCloudPurgeListSchema.safeParse(raw);
  return parsed.success ? parsed.data : [];
}

export async function readPendingCloudPurgeQueue(
  db: FinPulseDatabase,
): Promise<PendingCloudPurgeItem[]> {
  const entry = await db.localState.get(LOCAL_STATE_KEYS.pendingCloudPurgeIds);
  if (entry === undefined) {
    return [];
  }
  return parsePendingCloudPurgeQueue(entry.value);
}

/**
 * Strips any restored or imported `(table, id)` pairs out of `pendingCloudPurgeIds`
 * inside an active Dexie transaction touching `db.localState` (or standalone).
 */
export async function stripRefsFromPendingCloudPurgeQueue(
  db: FinPulseDatabase,
  refsToStrip: ReadonlySet<string>,
  nowIso: string = new Date().toISOString(),
): Promise<number> {
  if (refsToStrip.size === 0) {
    return 0;
  }
  const entry = await db.localState.get(LOCAL_STATE_KEYS.pendingCloudPurgeIds);
  if (entry === undefined) {
    return 0;
  }
  const current = parsePendingCloudPurgeQueue(entry.value);
  const filtered = current.filter((item) => !refsToStrip.has(`${item.table}:${item.id}`));
  const removed = current.length - filtered.length;
  if (removed > 0) {
    await db.localState.put({
      key: LOCAL_STATE_KEYS.pendingCloudPurgeIds,
      value: filtered,
      updatedAt: nowIso,
    });
  }
  return removed;
}

/**
 * Merges pending cloud purge entries atomically inside a Dexie `rw` transaction on `localState`.
 */
export async function enqueuePendingCloudPurgeItems(
  db: FinPulseDatabase,
  addedItems: readonly PendingCloudPurgeItem[],
  nowIso: string = new Date().toISOString(),
): Promise<number> {
  if (addedItems.length === 0) {
    return 0;
  }
  return db.transaction('rw', db.localState, async () => {
    const existing = await readPendingCloudPurgeQueue(db);
    const merged = mergePurgeEntries(existing, addedItems);
    await db.localState.put({
      key: LOCAL_STATE_KEYS.pendingCloudPurgeIds,
      value: merged,
      updatedAt: nowIso,
    });
    return merged.length;
  });
}

export function mergePurgeEntries(
  existing: readonly PendingCloudPurgeItem[],
  added: readonly PendingCloudPurgeItem[],
): PendingCloudPurgeItem[] {
  const merged = new Map<string, PendingCloudPurgeItem>();
  for (const item of existing) {
    merged.set(`${item.table}:${item.id}`, item);
  }
  for (const item of added) {
    const key = `${item.table}:${item.id}`;
    const prev = merged.get(key);
    const tombstone = item.tombstone ?? prev?.tombstone;
    merged.set(key, {
      table: item.table,
      id: item.id,
      ...(tombstone !== undefined ? { tombstone } : {}),
    });
  }
  return [...merged.values()];
}

export function mergePendingCloudPurgeItems(
  existing: readonly PendingCloudPurgeItem[],
  addedRefs: readonly SyncedRecordRef[],
  tombstones: readonly SyncPushRecord[],
): PendingCloudPurgeItem[] {
  const tombstoneByKey = new Map<string, SyncPushRecord>();
  for (const t of tombstones) {
    tombstoneByKey.set(`${t.table}:${t.record.id}`, t);
  }
  const added: PendingCloudPurgeItem[] = addedRefs.map((ref) => {
    const tombstone = tombstoneByKey.get(`${ref.table}:${ref.id}`);
    return {
      table: ref.table,
      id: ref.id,
      ...(tombstone !== undefined ? { tombstone } : {}),
    };
  });
  return mergePurgeEntries(existing, added);
}

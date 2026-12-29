import type { SyncEntityName } from '../../shared/constants';
import {
  SYNC_BATCH_MAX_RECORDS_PER_CHUNK,
  SYNC_BATCH_MAX_STATEMENTS,
  clampFutureTimestamp,
  compareLww,
  sortPushRecordsTopologically,
  type SyncPushOutcome,
  type SyncPushRecord,
  type SyncPushRejectReason,
  type SyncPushRequest,
  type SyncPushResponse,
} from '../../shared/sync';
import {
  SYNC_TABLE_REGISTRY,
  deserializeSqlRow,
  readCurrentSyncSeq,
  serializeRecordParams,
} from './table-registry';

const MAX_IN_PARAMS = 80;
const MAX_UNIQUE_RACE_RETRIES = 2;

interface PreparedPushItem {
  readonly item: SyncPushRecord;
  readonly key: string;
  readonly appliedCreatedAt: string;
  readonly appliedUpdatedAt: string;
  readonly appliedDeletedAt: string | null;
  readonly wasClockClamped: boolean;
}

function recordKey(table: SyncEntityName, id: string): string {
  return `${table}:${id}`;
}

function normalizeAndClampItem(item: SyncPushRecord, nowMs: number): PreparedPushItem {
  const created = clampFutureTimestamp(item.record.createdAt, nowMs);
  const updated = clampFutureTimestamp(item.record.updatedAt, nowMs);
  const deleted =
    item.record.deletedAt !== null ? clampFutureTimestamp(item.record.deletedAt, nowMs) : null;

  const wasClockClamped = created.clamped || updated.clamped || (deleted?.clamped ?? false);
  const normalizedRecord = {
    ...item.record,
    createdAt: created.value,
    updatedAt: updated.value,
    deletedAt: deleted?.value ?? null,
  };

  return {
    item: { table: item.table, record: normalizedRecord } as SyncPushRecord,
    key: recordKey(item.table, item.record.id),
    appliedCreatedAt: created.value,
    appliedUpdatedAt: updated.value,
    appliedDeletedAt: deleted?.value ?? null,
    wasClockClamped,
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.toUpperCase().includes('UNIQUE CONSTRAINT');
}

function classifyConstraintError(err: unknown): SyncPushRejectReason {
  const msg = (err instanceof Error ? err.message : String(err)).toUpperCase();
  if (msg.includes('FOREIGN KEY')) {
    return 'fk_missing';
  }
  return 'db_constraint_error';
}

function errorSummary(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.length > 180 ? msg.slice(0, 180) : msg;
}

function rejectSingle(
  entry: PreparedPushItem,
  err: unknown,
  outcomes: Map<string, SyncPushOutcome>,
): void {
  outcomes.set(entry.key, {
    table: entry.item.table,
    id: entry.item.record.id,
    status: 'rejected',
    reason: classifyConstraintError(err),
    message: errorSummary(err),
  });
}

async function fetchExistingByIds(
  db: D1Database,
  table: SyncEntityName,
  ids: readonly string[],
): Promise<Map<string, SyncPushRecord>> {
  const result = new Map<string, SyncPushRecord>();
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) {
    return result;
  }
  const meta = SYNC_TABLE_REGISTRY[table];
  for (let i = 0; i < uniqueIds.length; i += MAX_IN_PARAMS) {
    const slice = uniqueIds.slice(i, i + MAX_IN_PARAMS);
    const placeholders = slice.map((_, idx) => `?${String(idx + 1)}`).join(', ');
    const query = `SELECT ${meta.selectColsSql} FROM ${meta.sqlTable} WHERE id IN (${placeholders})`;
    const rows = await db
      .prepare(query)
      .bind(...slice)
      .all();
    for (const row of rows.results) {
      const canonical = deserializeSqlRow(meta, row);
      result.set(canonical.record.id, canonical);
    }
  }
  return result;
}

async function fetchExistingByUniqueKeys(
  db: D1Database,
  items: readonly PreparedPushItem[],
): Promise<Map<string, SyncPushRecord>> {
  const found = new Map<string, SyncPushRecord>();
  const seenKeys = new Set<string>();
  const lookups: Array<{
    table: SyncEntityName;
    stmt: D1PreparedStatement;
    keyString: string;
  }> = [];

  for (const entry of items) {
    const meta = SYNC_TABLE_REGISTRY[entry.item.table];
    const lookup = meta.extractUniqueKey(entry.item.record);
    if (lookup === null || seenKeys.has(lookup.keyString)) {
      continue;
    }
    seenKeys.add(lookup.keyString);
    const whereClause = lookup.whereCols
      .map((col, idx) => `${col} = ?${String(idx + 1)}`)
      .join(' AND ');
    lookups.push({
      table: entry.item.table,
      stmt: db
        .prepare(`SELECT ${meta.selectColsSql} FROM ${meta.sqlTable} WHERE ${whereClause} LIMIT 1`)
        .bind(...lookup.values),
      keyString: lookup.keyString,
    });
  }

  for (let i = 0; i < lookups.length; i += SYNC_BATCH_MAX_STATEMENTS) {
    const slice = lookups.slice(i, i + SYNC_BATCH_MAX_STATEMENTS);
    const results = await db.batch(slice.map((l) => l.stmt));
    for (let j = 0; j < slice.length; j += 1) {
      const lookup = slice[j];
      const firstRow = results[j]?.results[0];
      if (lookup !== undefined && firstRow !== undefined && firstRow !== null) {
        const meta = SYNC_TABLE_REGISTRY[lookup.table];
        found.set(lookup.keyString, deserializeSqlRow(meta, firstRow as Record<string, unknown>));
      }
    }
  }

  return found;
}

async function fetchCategoryIdsWithChildren(
  db: D1Database,
  parentIds: readonly string[],
): Promise<Set<string>> {
  const hasChildren = new Set<string>();
  const uniqueIds = [...new Set(parentIds)];
  for (let i = 0; i < uniqueIds.length; i += MAX_IN_PARAMS) {
    const slice = uniqueIds.slice(i, i + MAX_IN_PARAMS);
    const placeholders = slice.map((_, idx) => `?${String(idx + 1)}`).join(', ');
    const res = await db
      .prepare(`SELECT DISTINCT parent_id FROM categories WHERE parent_id IN (${placeholders})`)
      .bind(...slice)
      .all();
    for (const row of res.results) {
      if (typeof row['parent_id'] === 'string') {
        hasChildren.add(row['parent_id']);
      }
    }
  }
  return hasChildren;
}

/**
 * Validates max category depth = 2 using LWW-effective parent links:
 * - Skips stale category updates (which will lose LWW) so they cannot poison or bypass children.
 * - Rejects reparenting an existing root category that already has children (prevents 3-level trees).
 * - Marks rejected categories as depth >= 3 so depth-4 descendants also reject with `category_depth_exceeded`.
 */
async function validateCategoryDepths(
  db: D1Database,
  sortedItems: readonly PreparedPushItem[],
  rejections: Map<string, SyncPushOutcome>,
): Promise<PreparedPushItem[]> {
  const catItems = sortedItems.filter((e) => e.item.table === 'categories');
  if (catItems.length === 0) {
    return [...sortedItems];
  }

  const incomingCatIds = catItems.map((e) => e.item.record.id);
  const incomingCatIdSet = new Set(incomingCatIds);
  const externalParentIds = new Set<string>();
  const reparentCandidates = new Set<string>();

  for (const entry of catItems) {
    if (entry.item.table === 'categories' && entry.item.record.parentId !== null) {
      reparentCandidates.add(entry.item.record.id);
      if (!incomingCatIdSet.has(entry.item.record.parentId)) {
        externalParentIds.add(entry.item.record.parentId);
      }
    }
  }

  const [existingIncoming, existingExternalParents, dbParentsWithChildren] = await Promise.all([
    fetchExistingByIds(db, 'categories', incomingCatIds),
    fetchExistingByIds(db, 'categories', [...externalParentIds]),
    fetchCategoryIdsWithChildren(db, [...reparentCandidates]),
  ]);

  // Track effective depth (1 = root, 2 = sub-category, 3 = invalid / exceeded).
  const depthOf = new Map<string, number>();
  for (const [id, rec] of existingExternalParents) {
    if (rec.table === 'categories') {
      depthOf.set(id, rec.record.parentId === null ? 1 : 2);
    }
  }
  for (const [id, rec] of existingIncoming) {
    if (rec.table === 'categories') {
      depthOf.set(id, rec.record.parentId === null ? 1 : 2);
    }
  }

  const kept: PreparedPushItem[] = [];
  for (const entry of sortedItems) {
    if (entry.item.table !== 'categories') {
      kept.push(entry);
      continue;
    }

    const existing = existingIncoming.get(entry.item.record.id);
    if (existing !== undefined && compareLww(entry.item.record, existing.record) <= 0) {
      // Stale/idempotent update will not overwrite DB; keep existing effective depth untouched.
      kept.push(entry);
      continue;
    }

    const parentId = entry.item.record.parentId;
    if (parentId === null) {
      depthOf.set(entry.item.record.id, 1);
      kept.push(entry);
      continue;
    }

    const parentDepth = depthOf.get(parentId);
    if (parentDepth !== undefined && parentDepth >= 2) {
      depthOf.set(entry.item.record.id, parentDepth + 1);
      rejections.set(entry.key, {
        table: 'categories',
        id: entry.item.record.id,
        status: 'rejected',
        reason: 'category_depth_exceeded',
        message: 'Categories cannot exceed 2 levels (parent -> sub-category).',
      });
      continue;
    }

    if (dbParentsWithChildren.has(entry.item.record.id)) {
      depthOf.set(entry.item.record.id, 3);
      rejections.set(entry.key, {
        table: 'categories',
        id: entry.item.record.id,
        status: 'rejected',
        reason: 'category_depth_exceeded',
        message: 'Cannot nest a category that already has sub-categories.',
      });
      continue;
    }

    depthOf.set(entry.item.record.id, 2);
    kept.push(entry);
  }

  return kept;
}

function makeAcceptedOutcome(
  entry: PreparedPushItem,
  syncSeq: number,
  canonicalOverride?: SyncPushRecord,
): SyncPushOutcome {
  if (canonicalOverride !== undefined) {
    return {
      table: entry.item.table,
      id: entry.item.record.id,
      status: 'accepted',
      syncSeq: canonicalOverride.record.syncSeq,
      appliedCreatedAt: canonicalOverride.record.createdAt,
      appliedUpdatedAt: canonicalOverride.record.updatedAt,
      appliedDeletedAt: canonicalOverride.record.deletedAt,
      wasClockClamped: entry.wasClockClamped,
    };
  }
  return {
    table: entry.item.table,
    id: entry.item.record.id,
    status: 'accepted',
    syncSeq,
    appliedCreatedAt: entry.appliedCreatedAt,
    appliedUpdatedAt: entry.appliedUpdatedAt,
    appliedDeletedAt: entry.appliedDeletedAt,
    wasClockClamped: entry.wasClockClamped,
  };
}

/**
 * Executes a candidate batch atomically with `sync_state` incremented as statement #1.
 * On non-UNIQUE constraint failures, recursively bisects the topologically ordered
 * candidate list so ONLY poison-pill row(s) are rejected and valid siblings commit.
 */
async function executeBatchWithIsolation(
  db: D1Database,
  candidates: readonly PreparedPushItem[],
  nowIso: string,
  outcomes: Map<string, SyncPushOutcome>,
): Promise<boolean> {
  if (candidates.length === 0) {
    return false;
  }

  const bumpStmt = db
    .prepare(
      'UPDATE sync_state SET current_seq = current_seq + 1, updated_at = ?1 WHERE id = 1 RETURNING current_seq',
    )
    .bind(nowIso);
  const upsertStmts = candidates.map((entry) => {
    const meta = SYNC_TABLE_REGISTRY[entry.item.table];
    const params = serializeRecordParams(meta, entry.item.record);
    return db.prepare(meta.upsertSql).bind(...params);
  });

  let batchResults: D1Result[];
  try {
    batchResults = await db.batch([bumpStmt, ...upsertStmts]);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw err;
    }
    if (candidates.length === 1) {
      const only = candidates[0];
      if (only !== undefined) {
        rejectSingle(only, err, outcomes);
      }
      return false;
    }
    const mid = Math.floor(candidates.length / 2);
    await executeBatchWithIsolation(db, candidates.slice(0, mid), nowIso, outcomes);
    await executeBatchWithIsolation(db, candidates.slice(mid), nowIso, outcomes);
    return true;
  }

  const bumpRow = batchResults[0]?.results[0] as { current_seq?: number } | undefined;
  const batchSeq =
    typeof bumpRow?.current_seq === 'number' ? bumpRow.current_seq : await readCurrentSyncSeq(db);

  // Batch refetch any race-guard rows whose `meta.changes === 0`.
  const zeroChangeByTable = new Map<SyncEntityName, PreparedPushItem[]>();
  for (let i = 0; i < candidates.length; i += 1) {
    const entry = candidates[i];
    if (entry === undefined) {
      continue;
    }
    if ((batchResults[i + 1]?.meta.changes ?? 0) > 0) {
      outcomes.set(entry.key, makeAcceptedOutcome(entry, batchSeq));
    } else {
      const list = zeroChangeByTable.get(entry.item.table) ?? [];
      list.push(entry);
      zeroChangeByTable.set(entry.item.table, list);
    }
  }

  for (const [table, entries] of zeroChangeByTable) {
    const refetched = await fetchExistingByIds(
      db,
      table,
      entries.map((e) => e.item.record.id),
    );
    for (const entry of entries) {
      const current = refetched.get(entry.item.record.id);
      if (current === undefined) {
        outcomes.set(entry.key, {
          table: entry.item.table,
          id: entry.item.record.id,
          status: 'rejected',
          reason: 'db_constraint_error',
          message: 'Record was neither inserted nor found after batch commit.',
        });
        continue;
      }
      if (compareLww(entry.item.record, current.record) === 0) {
        outcomes.set(entry.key, makeAcceptedOutcome(entry, current.record.syncSeq, current));
      } else {
        outcomes.set(entry.key, {
          table: entry.item.table,
          id: entry.item.record.id,
          status: 'stale_conflict',
          canonicalRecord: current,
        });
      }
    }
  }

  return true;
}

async function processChunk(
  db: D1Database,
  chunk: readonly PreparedPushItem[],
  nowIso: string,
  outcomes: Map<string, SyncPushOutcome>,
  retryCount = 0,
): Promise<void> {
  const idsByTable = new Map<SyncEntityName, string[]>();
  for (const entry of chunk) {
    const list = idsByTable.get(entry.item.table) ?? [];
    list.push(entry.item.record.id);
    idsByTable.set(entry.item.table, list);
  }

  const existingByTableAndKey = new Map<string, SyncPushRecord>();
  for (const [table, ids] of idsByTable) {
    const found = await fetchExistingByIds(db, table, ids);
    for (const [id, rec] of found) {
      existingByTableAndKey.set(recordKey(table, id), rec);
    }
  }

  const existingByUnique = await fetchExistingByUniqueKeys(db, chunk);
  const claimedUniqueInChunk = new Map<string, PreparedPushItem>();
  const deferredUniqueLosers: Array<{ entry: PreparedPushItem; owner: PreparedPushItem }> = [];
  const candidates: PreparedPushItem[] = [];

  for (const entry of chunk) {
    const existing = existingByTableAndKey.get(entry.key);
    const meta = SYNC_TABLE_REGISTRY[entry.item.table];
    const uniqueLookup = meta.extractUniqueKey(entry.item.record);

    if (uniqueLookup !== null) {
      const dbConflict = existingByUnique.get(uniqueLookup.keyString);
      if (dbConflict !== undefined && dbConflict.record.id !== entry.item.record.id) {
        outcomes.set(entry.key, {
          table: entry.item.table,
          id: entry.item.record.id,
          status: 'unique_conflict',
          canonicalRecord: dbConflict,
        });
        continue;
      }
      const inChunkOwner = claimedUniqueInChunk.get(uniqueLookup.keyString);
      if (inChunkOwner !== undefined && inChunkOwner.item.record.id !== entry.item.record.id) {
        // Defer resolution until after `inChunkOwner` commits or fails isolation.
        deferredUniqueLosers.push({ entry, owner: inChunkOwner });
        continue;
      }
      claimedUniqueInChunk.set(uniqueLookup.keyString, entry);
    }

    if (existing !== undefined) {
      const cmp = compareLww(entry.item.record, existing.record);
      if (cmp === 0) {
        outcomes.set(entry.key, makeAcceptedOutcome(entry, existing.record.syncSeq, existing));
        continue;
      }
      if (cmp < 0) {
        outcomes.set(entry.key, {
          table: entry.item.table,
          id: entry.item.record.id,
          status: 'stale_conflict',
          canonicalRecord: existing,
        });
        continue;
      }
    }

    candidates.push(entry);
  }

  if (candidates.length > 0) {
    try {
      await executeBatchWithIsolation(db, candidates, nowIso, outcomes);
    } catch (err) {
      if (isUniqueConstraintError(err) && retryCount < MAX_UNIQUE_RACE_RETRIES) {
        await processChunk(db, chunk, nowIso, outcomes, retryCount + 1);
        return;
      }
      if (candidates.length === 1) {
        const only = candidates[0];
        if (only !== undefined) {
          rejectSingle(only, err, outcomes);
        }
      } else {
        const mid = Math.floor(candidates.length / 2);
        await processChunk(db, candidates.slice(0, mid), nowIso, outcomes, retryCount);
        await processChunk(db, candidates.slice(mid), nowIso, outcomes, retryCount);
        return;
      }
    }
  }

  if (deferredUniqueLosers.length === 0) {
    return;
  }

  // Batch-fetch committed owners so we NEVER emit a phantom canonical record for a rejected winner.
  const ownerIdsByTable = new Map<SyncEntityName, string[]>();
  for (const { owner } of deferredUniqueLosers) {
    const list = ownerIdsByTable.get(owner.item.table) ?? [];
    list.push(owner.item.record.id);
    ownerIdsByTable.set(owner.item.table, list);
  }
  const committedOwners = new Map<string, SyncPushRecord>();
  for (const [table, ids] of ownerIdsByTable) {
    const found = await fetchExistingByIds(db, table, ids);
    for (const [id, rec] of found) {
      committedOwners.set(recordKey(table, id), rec);
    }
  }

  const retryCandidates: PreparedPushItem[] = [];
  for (const { entry, owner } of deferredUniqueLosers) {
    const committed = committedOwners.get(owner.key);
    if (committed !== undefined) {
      outcomes.set(entry.key, {
        table: entry.item.table,
        id: entry.item.record.id,
        status: 'unique_conflict',
        canonicalRecord: committed,
      });
    } else {
      // Earlier candidate failed (e.g., fk_missing): give the valid deferred sibling a fair shot!
      retryCandidates.push(entry);
    }
  }

  if (retryCandidates.length > 0) {
    await processChunk(db, retryCandidates, nowIso, outcomes, retryCount);
  }
}

export async function handleSyncPush(
  db: D1Database,
  request: SyncPushRequest,
  now: Date,
): Promise<SyncPushResponse> {
  const nowMs = now.getTime();
  const nowIso = new Date(nowMs).toISOString();

  if (request.records.length === 0) {
    return {
      serverTime: nowIso,
      currentSeq: await readCurrentSyncSeq(db),
      results: [],
    };
  }

  // Deduplicate duplicate (table, id) entries within the same HTTP request using LWW,
  // remembering stale losers so every caller-supplied entry gets an explicit outcome.
  const winners = new Map<string, PreparedPushItem>();
  const inBatchStaleLosers: PreparedPushItem[] = [];
  for (const rawRecord of request.records) {
    const normalized = normalizeAndClampItem(rawRecord, nowMs);
    const prev = winners.get(normalized.key);
    if (prev === undefined) {
      winners.set(normalized.key, normalized);
    } else if (compareLww(normalized.item.record, prev.item.record) > 0) {
      inBatchStaleLosers.push(prev);
      winners.set(normalized.key, normalized);
    } else {
      inBatchStaleLosers.push(normalized);
    }
  }

  const ordered = sortPushRecordsTopologically(
    [...winners.values()].map((w) => ({
      table: w.item.table,
      record: w.item.record,
      prepared: w,
    })),
  );

  const outcomes = new Map<string, SyncPushOutcome>();
  for (const cyclic of ordered.cycles) {
    outcomes.set(cyclic.prepared.key, {
      table: cyclic.table,
      id: cyclic.record.id,
      status: 'rejected',
      reason: 'cycle_detected',
      message: 'Self-referencing parent cycle detected.',
    });
  }

  const depthValid = await validateCategoryDepths(
    db,
    ordered.sorted.map((s) => s.prepared),
    outcomes,
  );

  for (let i = 0; i < depthValid.length; i += SYNC_BATCH_MAX_RECORDS_PER_CHUNK) {
    const chunk = depthValid.slice(i, i + SYNC_BATCH_MAX_RECORDS_PER_CHUNK);
    await processChunk(db, chunk, nowIso, outcomes);
  }

  const results: SyncPushOutcome[] = [];
  for (const entry of ordered.sorted) {
    const outcome = outcomes.get(entry.prepared.key);
    if (outcome !== undefined) {
      results.push(outcome);
    }
  }
  for (const cyclic of ordered.cycles) {
    const outcome = outcomes.get(cyclic.prepared.key);
    if (outcome !== undefined) {
      results.push(outcome);
    }
  }

  // Emit explicit stale_conflict outcomes for duplicate (table, id) losers in the same request.
  if (inBatchStaleLosers.length > 0) {
    const idsByTable = new Map<SyncEntityName, string[]>();
    for (const loser of inBatchStaleLosers) {
      const list = idsByTable.get(loser.item.table) ?? [];
      list.push(loser.item.record.id);
      idsByTable.set(loser.item.table, list);
    }
    const latestByKey = new Map<string, SyncPushRecord>();
    for (const [table, ids] of idsByTable) {
      const found = await fetchExistingByIds(db, table, ids);
      for (const [id, rec] of found) {
        latestByKey.set(recordKey(table, id), rec);
      }
    }
    for (const loser of inBatchStaleLosers) {
      const canonical = latestByKey.get(loser.key);
      if (canonical !== undefined) {
        results.push({
          table: loser.item.table,
          id: loser.item.record.id,
          status: 'stale_conflict',
          canonicalRecord: canonical,
        });
      }
    }
  }

  return {
    serverTime: nowIso,
    currentSeq: await readCurrentSyncSeq(db),
    results,
  };
}

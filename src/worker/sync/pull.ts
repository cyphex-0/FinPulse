import { SYNC_ENTITY_ORDER } from '../../shared/constants';
import {
  SYNC_DEFAULT_PULL_PAGE_SIZE,
  decodePullToken,
  encodePullToken,
  type SyncPullResponse,
  type SyncPushRecord,
} from '../../shared/sync';
import { SYNC_TABLE_REGISTRY, deserializeSqlRow, readCurrentSyncSeq } from './table-registry';

export type PullHandlerResult =
  { ok: true; data: SyncPullResponse } | { ok: false; status: 400; error: string };

export async function handleSyncPull(
  db: D1Database,
  params: { sinceSeq?: number; token?: string; limit?: number },
  now: Date,
): Promise<PullHandlerResult> {
  const serverTime = now.toISOString();
  const limit = params.limit ?? SYNC_DEFAULT_PULL_PAGE_SIZE;

  const currentSeq = await readCurrentSyncSeq(db);
  let fromSeq: number;
  let snapshotSeq: number;
  let startTableIndex: number;
  let activeCursor: { lastSeq: number; lastId: string } | null = null;

  if (params.token !== undefined) {
    const decoded = decodePullToken(params.token);
    if (decoded === null) {
      return { ok: false, status: 400, error: 'Invalid pull continuation token.' };
    }
    // Guard against mid-pagination D1 Time Travel PITR rollback.
    if (decoded.snapshotSeq > currentSeq) {
      return {
        ok: true,
        data: {
          serverTime,
          snapshotSeq: currentSeq,
          resetRequired: true,
          hasMore: false,
          nextToken: null,
          changes: [],
        },
      };
    }
    fromSeq = decoded.fromSeq;
    snapshotSeq = decoded.snapshotSeq;
    startTableIndex = decoded.tableIndex;
    activeCursor = { lastSeq: decoded.lastSeq, lastId: decoded.lastId };
  } else {
    fromSeq = params.sinceSeq ?? 0;
    snapshotSeq = currentSeq;
    startTableIndex = 0;

    // D1 Time Travel PITR rollback safety: client cursor ahead of server sequence.
    if (fromSeq > snapshotSeq) {
      return {
        ok: true,
        data: {
          serverTime,
          snapshotSeq,
          resetRequired: true,
          hasMore: false,
          nextToken: null,
          changes: [],
        },
      };
    }
  }

  if (fromSeq >= snapshotSeq) {
    return {
      ok: true,
      data: {
        serverTime,
        snapshotSeq,
        resetRequired: false,
        hasMore: false,
        nextToken: null,
        changes: [],
      },
    };
  }

  const changes: SyncPushRecord[] = [];
  let hasMore = false;
  let nextToken: string | null = null;

  for (let tableIndex = startTableIndex; tableIndex < SYNC_ENTITY_ORDER.length; tableIndex += 1) {
    const entityName = SYNC_ENTITY_ORDER[tableIndex];
    if (entityName === undefined) {
      break;
    }
    const remaining = limit - changes.length;
    if (remaining <= 0) {
      break;
    }

    const meta = SYNC_TABLE_REGISTRY[entityName];
    const queryLimit = remaining + 1;

    // Continuation page omits the redundant `sync_seq > ?1` predicate so SQLite seeks
    // directly on the composite `idx_<table>_sync_seq_id` B-tree key `(sync_seq, id)`.
    const sqlResult =
      activeCursor !== null
        ? await db
            .prepare(
              `SELECT ${meta.selectColsSql} FROM ${meta.sqlTable} ` +
                `WHERE (sync_seq, id) > (?1, ?2) AND sync_seq <= ?3 ` +
                `ORDER BY sync_seq ASC, id ASC LIMIT ?4`,
            )
            .bind(activeCursor.lastSeq, activeCursor.lastId, snapshotSeq, queryLimit)
            .all()
        : await db
            .prepare(
              `SELECT ${meta.selectColsSql} FROM ${meta.sqlTable} ` +
                `WHERE sync_seq > ?1 AND sync_seq <= ?2 ` +
                `ORDER BY sync_seq ASC, id ASC LIMIT ?3`,
            )
            .bind(fromSeq, snapshotSeq, queryLimit)
            .all();

    const rows = sqlResult.results;
    const sliceCount = rows.length > remaining ? remaining : rows.length;
    for (let i = 0; i < sliceCount; i += 1) {
      const row = rows[i];
      if (row !== undefined) {
        changes.push(deserializeSqlRow(meta, row));
      }
    }

    const shouldContinue =
      rows.length > remaining ||
      (changes.length >= limit && tableIndex + 1 < SYNC_ENTITY_ORDER.length);
    if (shouldContinue) {
      const last = changes[changes.length - 1];
      if (last !== undefined) {
        hasMore = true;
        nextToken = encodePullToken({
          fromSeq,
          snapshotSeq,
          tableIndex,
          lastSeq: last.record.syncSeq,
          lastId: last.record.id,
        });
      }
      break;
    }

    activeCursor = null;
  }

  return {
    ok: true,
    data: {
      serverTime,
      snapshotSeq,
      resetRequired: false,
      hasMore,
      nextToken,
      changes,
    },
  };
}

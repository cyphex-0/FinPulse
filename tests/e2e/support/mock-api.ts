import type { BrowserContext, Route } from '@playwright/test';
import { SYNC_ENTITY_ORDER, type SyncEntityName } from '../../../src/shared/constants';
import {
  DRIVE_BACKUP_FOLDER_NAME,
  extractEnvelopeHeaderSummary,
  type DriveSnapshotMetadata,
} from '../../../src/shared/drive';
import {
  compareLww,
  decodePullToken,
  encodePullToken,
  normalizeUtcIso,
  type SyncPurgeItemsResponse,
  type SyncPurgeResponse,
  type SyncPullResponse,
  type SyncPushOutcome,
  type SyncPushRecord,
  type SyncPushResponse,
} from '../../../src/shared/sync';

export const E2E_OWNER_EMAIL = 'owner@example.invalid';
export const E2E_OWNER_NAME = 'FinPulse Owner';
export const E2E_DEFAULT_ORIGIN = 'http://127.0.0.1:4173';

interface StoredRecord {
  record: Record<string, unknown> & {
    id: string;
    createdAt: string;
    updatedAt: string;
    deletedAt: string | null;
    deviceId: string;
    syncSeq: number;
  };
}

interface StoredDriveSnapshot {
  metadata: DriveSnapshotMetadata;
  rawJson: string;
}

export interface MockApiOptions {
  origin?: string;
  authenticatedInitially?: boolean;
  failSync?: boolean;
  driveConfigured?: boolean;
  driveConnected?: boolean;
  pullPageLimitOverride?: number;
}

function makeJsonResponse(
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>,
): { status: number; contentType: string; headers: Record<string, string>; body: string } {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    headers: {
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  };
}

function extractUniqueKey(table: SyncEntityName, rec: Record<string, unknown>): string | null {
  if (table === 'monthlyGoals' && typeof rec.monthKey === 'string') {
    return `monthlyGoals:${rec.monthKey}`;
  }
  if (
    table === 'recurringOccurrences' &&
    typeof rec.ruleId === 'string' &&
    typeof rec.cycleKey === 'string'
  ) {
    return `recurringOccurrences:${rec.ruleId}:${rec.cycleKey}`;
  }
  if (
    table === 'transactions' &&
    typeof rec.recurringRuleId === 'string' &&
    typeof rec.recurringCycleKey === 'string'
  ) {
    return `transactions:${rec.recurringRuleId}:${rec.recurringCycleKey}`;
  }
  return null;
}

/**
 * Deterministic in-memory FinPulse server mock matching Phase 2/4/11/12 HTTP & Zod contracts.
 * Scoped strictly to `<origin>/api/**` so static assets and `/sw.js` hit the real static server
 * and Service Worker cache cleanly.
 */
export class MockFinPulseApi {
  readonly origin: string;
  private authenticated: boolean;
  private failSync: boolean;
  private driveConfigured: boolean;
  private driveConnected: boolean;
  private driveLastBackupAt: string | null = null;
  private driveLastBackupFileId: string | null = null;
  private driveLastBackupChecksum: string | null = null;
  private driveSnapshots: StoredDriveSnapshot[] = [];
  private seq = 0;
  private pushCount = 0;
  private readonly pullPageLimitOverride: number | undefined;
  private readonly tables = new Map<SyncEntityName, Map<string, StoredRecord>>();

  constructor(options?: MockApiOptions) {
    this.origin = options?.origin ?? E2E_DEFAULT_ORIGIN;
    this.authenticated = options?.authenticatedInitially ?? false;
    this.failSync = options?.failSync ?? false;
    this.driveConfigured = options?.driveConfigured ?? true;
    this.driveConnected = options?.driveConnected ?? false;
    this.pullPageLimitOverride = options?.pullPageLimitOverride;
    for (const table of SYNC_ENTITY_ORDER) {
      this.tables.set(table, new Map());
    }
  }

  setAuthenticated(value: boolean): void {
    this.authenticated = value;
  }

  setFailSync(value: boolean): void {
    this.failSync = value;
  }

  seedRecords(items: readonly SyncPushRecord[]): void {
    this.seq += 1;
    const batchSeq = this.seq;
    for (const item of items) {
      const store = this.tables.get(item.table);
      if (store === undefined) {
        continue;
      }
      const raw = item.record as Record<string, unknown>;
      const id = typeof raw.id === 'string' ? raw.id : '';
      const updatedAt =
        typeof raw.updatedAt === 'string'
          ? normalizeUtcIso(raw.updatedAt)
          : new Date().toISOString();
      const createdAt =
        typeof raw.createdAt === 'string' ? normalizeUtcIso(raw.createdAt) : updatedAt;
      const deletedAt = typeof raw.deletedAt === 'string' ? normalizeUtcIso(raw.deletedAt) : null;
      const deviceId = typeof raw.deviceId === 'string' ? raw.deviceId : 'seed-device';
      store.set(id, {
        record: {
          ...raw,
          id,
          createdAt,
          updatedAt,
          deletedAt,
          deviceId,
          syncSeq: batchSeq,
        },
      });
    }
  }

  getRecords<T extends Record<string, unknown> = Record<string, unknown>>(
    table: SyncEntityName,
  ): T[] {
    const store = this.tables.get(table);
    if (store === undefined) {
      return [];
    }
    return [...store.values()].map((entry) => entry.record as T);
  }

  getCurrentSeq(): number {
    return this.seq;
  }

  getPushCount(): number {
    return this.pushCount;
  }

  /** Direct protocol helpers (reused by unit contract tests without launching a browser). */
  processPush(records: readonly SyncPushRecord[]): SyncPushResponse {
    this.pushCount += 1;
    const serverTime = new Date().toISOString();
    const results: SyncPushOutcome[] = [];
    let bumped = false;
    let chunkSeq = this.seq;

    for (const item of records) {
      const store = this.tables.get(item.table);
      if (store === undefined) {
        continue;
      }
      const incoming = item.record as StoredRecord['record'];
      const incomingCreatedAt = normalizeUtcIso(incoming.createdAt);
      const incomingUpdatedAt = normalizeUtcIso(incoming.updatedAt);
      const incomingDeletedAt =
        incoming.deletedAt !== null ? normalizeUtcIso(incoming.deletedAt) : null;

      // Unique natural-key conflict guard (recurring dedup & monthlyGoals.monthKey).
      const incomingUnique = extractUniqueKey(item.table, incoming);
      if (incomingUnique !== null) {
        const conflict = [...store.values()].find(
          (entry) =>
            entry.record.id !== incoming.id &&
            extractUniqueKey(item.table, entry.record) === incomingUnique,
        );
        if (conflict !== undefined) {
          results.push({
            table: item.table,
            id: incoming.id,
            status: 'unique_conflict',
            canonicalRecord: {
              table: item.table,
              record: { ...conflict.record },
            } as SyncPushRecord,
          });
          continue;
        }
      }

      const existing = store.get(incoming.id);
      if (existing !== undefined) {
        const cmp = compareLww(
          { updatedAt: incomingUpdatedAt, deviceId: incoming.deviceId },
          { updatedAt: existing.record.updatedAt, deviceId: existing.record.deviceId },
        );
        if (cmp < 0) {
          results.push({
            table: item.table,
            id: incoming.id,
            status: 'stale_conflict',
            canonicalRecord: {
              table: item.table,
              record: { ...existing.record },
            } as SyncPushRecord,
          });
          continue;
        }
        // Idempotent retry / exact LWW tie preserves existing server syncSeq.
        if (cmp === 0) {
          results.push({
            table: item.table,
            id: incoming.id,
            status: 'accepted',
            syncSeq: existing.record.syncSeq,
            appliedCreatedAt: existing.record.createdAt,
            appliedUpdatedAt: existing.record.updatedAt,
            appliedDeletedAt: existing.record.deletedAt,
            wasClockClamped: false,
          });
          continue;
        }
      }

      if (!bumped) {
        this.seq += 1;
        chunkSeq = this.seq;
        bumped = true;
      }

      const stored: StoredRecord = {
        record: {
          ...incoming,
          createdAt: incomingCreatedAt,
          updatedAt: incomingUpdatedAt,
          deletedAt: incomingDeletedAt,
          syncSeq: chunkSeq,
        },
      };
      store.set(incoming.id, stored);
      results.push({
        table: item.table,
        id: incoming.id,
        status: 'accepted',
        syncSeq: chunkSeq,
        appliedCreatedAt: incomingCreatedAt,
        appliedUpdatedAt: incomingUpdatedAt,
        appliedDeletedAt: incomingDeletedAt,
        wasClockClamped: false,
      });
    }

    return {
      serverTime,
      currentSeq: this.seq,
      results,
    };
  }

  processPull(url: URL): SyncPullResponse {
    const serverTime = new Date().toISOString();
    const tokenParam = url.searchParams.get('token');
    const sinceParam = url.searchParams.get('sinceSeq');
    const requestedLimit = Number(url.searchParams.get('limit') ?? '250');
    const limit = this.pullPageLimitOverride ?? Math.max(1, Math.min(500, requestedLimit || 250));

    let fromSeq = 0;
    let snapshotSeq = this.seq;
    let tableIndex = 0;
    let lastSeq = 0;
    let lastId = '';

    if (tokenParam !== null && tokenParam.length > 0) {
      const decoded = decodePullToken(tokenParam);
      if (decoded !== null) {
        fromSeq = decoded.fromSeq;
        snapshotSeq = decoded.snapshotSeq;
        tableIndex = decoded.tableIndex;
        lastSeq = decoded.lastSeq;
        lastId = decoded.lastId;
      }
    } else if (sinceParam !== null) {
      fromSeq = Math.max(0, Number(sinceParam) || 0);
    }

    if (fromSeq > this.seq || snapshotSeq > this.seq) {
      return {
        serverTime,
        snapshotSeq: this.seq,
        resetRequired: true,
        changes: [],
        nextToken: null,
        hasMore: false,
      };
    }

    const changes: SyncPushRecord[] = [];
    let currentTableIndex = tableIndex;

    while (currentTableIndex < SYNC_ENTITY_ORDER.length && changes.length < limit) {
      const table = SYNC_ENTITY_ORDER[currentTableIndex];
      if (table === undefined) break;
      const store = this.tables.get(table);
      const rows = [...(store?.values() ?? [])]
        .map((e) => e.record)
        .filter((r) => {
          if (r.syncSeq > snapshotSeq) return false;
          if (currentTableIndex === tableIndex && lastId.length > 0) {
            return r.syncSeq > lastSeq || (r.syncSeq === lastSeq && r.id > lastId);
          }
          return r.syncSeq > fromSeq;
        })
        .sort((a, b) =>
          a.syncSeq !== b.syncSeq ? a.syncSeq - b.syncSeq : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
        );

      const remaining = limit - changes.length;
      const slice = rows.slice(0, remaining);
      for (const rec of slice) {
        changes.push({ table, record: { ...rec } } as SyncPushRecord);
      }

      if (
        rows.length > remaining ||
        (changes.length >= limit && currentTableIndex + 1 < SYNC_ENTITY_ORDER.length)
      ) {
        const last = slice[slice.length - 1];
        if (last !== undefined) {
          return {
            serverTime,
            snapshotSeq,
            resetRequired: false,
            changes,
            nextToken: encodePullToken({
              fromSeq,
              snapshotSeq,
              tableIndex: currentTableIndex,
              lastSeq: last.syncSeq,
              lastId: last.id,
            }),
            hasMore: true,
          };
        }
      }

      currentTableIndex += 1;
      lastSeq = 0;
      lastId = '';
    }

    return {
      serverTime,
      snapshotSeq,
      resetRequired: false,
      changes,
      nextToken: null,
      hasMore: false,
    };
  }

  processPurge(retentionDaysInput?: number): SyncPurgeResponse {
    const serverTime = new Date().toISOString();
    const retentionDays = Math.max(30, retentionDaysInput ?? 30);
    const cutoffIso = new Date(Date.now() - retentionDays * 86_400_000).toISOString();
    const purgedByTable: Record<string, number> = {};
    let purgedTotal = 0;

    for (const table of [...SYNC_ENTITY_ORDER].reverse()) {
      const store = this.tables.get(table);
      if (store === undefined) continue;
      let count = 0;
      for (const [id, entry] of store) {
        if (entry.record.deletedAt !== null && entry.record.deletedAt <= cutoffIso) {
          store.delete(id);
          count += 1;
        }
      }
      purgedByTable[table] = count;
      purgedTotal += count;
    }

    return {
      serverTime,
      cutoffIso,
      retentionDays,
      purgedTotal,
      purgedByTable,
    };
  }

  processPurgeItems(
    items: ReadonlyArray<{ table: SyncEntityName; id: string }>,
  ): SyncPurgeItemsResponse {
    const serverTime = new Date().toISOString();
    const purgedByTable: Record<string, number> = {};
    let purgedTotal = 0;

    for (const ref of items) {
      const store = this.tables.get(ref.table);
      const existing = store?.get(ref.id);
      if (existing === undefined || existing.record.deletedAt === null) {
        continue;
      }
      store?.delete(ref.id);
      purgedByTable[ref.table] = (purgedByTable[ref.table] ?? 0) + 1;
      purgedTotal += 1;
    }

    return {
      serverTime,
      purgedTotal,
      purgedByTable,
    };
  }

  /**
   * Attaches route handlers strictly to `<origin>/api/**` at the BrowserContext level.
   * Never intercepts static files, `/sw.js`, `/manifest.webmanifest`, or `/assets/*`.
   */
  async attachToContext(context: BrowserContext): Promise<void> {
    await context.route(
      (url) => url.origin === this.origin && url.pathname.startsWith('/api/'),
      async (route) => {
        await this.handleRoute(route);
      },
    );
  }

  private getOwnerUser() {
    return {
      email: E2E_OWNER_EMAIL,
      displayName: E2E_OWNER_NAME,
      pictureUrl: null,
    };
  }

  private async fulfillDriveNotConnected(route: Route): Promise<void> {
    await route.fulfill(
      makeJsonResponse(409, {
        error: 'Google Drive is not connected yet.',
        code: 'drive_not_connected',
      }),
    );
  }

  private async handleRoute(route: Route): Promise<void> {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method().toUpperCase();
    const path = url.pathname;

    if (path === '/api/health' && method === 'GET') {
      await route.fulfill(
        makeJsonResponse(200, {
          status: 'ok',
          service: 'finpulse',
          timestamp: new Date().toISOString(),
        }),
      );
      return;
    }

    if (path === '/api/auth/session' && method === 'GET') {
      if (!this.authenticated) {
        await route.fulfill(makeJsonResponse(200, { authenticated: false, user: null }));
        return;
      }
      await route.fulfill(
        makeJsonResponse(200, { authenticated: true, user: this.getOwnerUser() }),
      );
      return;
    }

    if (path === '/api/auth/google' && method === 'POST') {
      const payload = req.postDataJSON() as { idToken?: unknown } | null;
      const token = typeof payload?.idToken === 'string' ? payload.idToken : '';
      if (token.startsWith('unauthorized:')) {
        await route.fulfill(makeJsonResponse(403, { error: 'Access denied' }));
        return;
      }
      if (token.startsWith('invalid:')) {
        await route.fulfill(makeJsonResponse(401, { error: 'Invalid or expired credential' }));
        return;
      }
      this.authenticated = true;
      await route.fulfill(
        makeJsonResponse(200, { authenticated: true, user: this.getOwnerUser() }),
      );
      return;
    }

    if (path === '/api/auth/logout' && method === 'POST') {
      this.authenticated = false;
      await route.fulfill(makeJsonResponse(200, { authenticated: false, user: null }));
      return;
    }

    // Fail-closed guard for all remaining /api/* endpoints.
    if (!this.authenticated) {
      await route.fulfill(makeJsonResponse(401, { error: 'Authentication required' }));
      return;
    }

    if (path === '/api/auth/me' && method === 'GET') {
      await route.fulfill(makeJsonResponse(200, { user: this.getOwnerUser() }));
      return;
    }

    if (path === '/api/sync/push' && method === 'POST') {
      if (this.failSync) {
        await route.fulfill(makeJsonResponse(503, { error: 'Simulated sync outage' }));
        return;
      }
      const payload = req.postDataJSON() as { records?: SyncPushRecord[] };
      await route.fulfill(makeJsonResponse(200, this.processPush(payload.records ?? [])));
      return;
    }

    if (path === '/api/sync/pull' && method === 'GET') {
      if (this.failSync) {
        await route.fulfill(makeJsonResponse(503, { error: 'Simulated sync outage' }));
        return;
      }
      await route.fulfill(makeJsonResponse(200, this.processPull(url)));
      return;
    }

    if (path === '/api/sync/purge' && method === 'POST') {
      const payload = req.postDataJSON() as { retentionDays?: number } | null;
      await route.fulfill(makeJsonResponse(200, this.processPurge(payload?.retentionDays)));
      return;
    }

    if (path === '/api/sync/purge-items' && method === 'POST') {
      const payload = req.postDataJSON() as {
        items?: Array<{ table: SyncEntityName; id: string }>;
      };
      await route.fulfill(makeJsonResponse(200, this.processPurgeItems(payload.items ?? [])));
      return;
    }

    // Drive endpoints (Phase 12 contracts).
    if (path === '/api/drive/status' && method === 'GET') {
      await route.fulfill(makeJsonResponse(200, this.getDriveStatusBody()));
      return;
    }

    if (path === '/api/drive/oauth/start' && method === 'POST') {
      await route.fulfill(
        makeJsonResponse(200, {
          state: 'e2e-mock-oauth-state',
          redirectUri: `${this.origin}/api/drive/oauth/callback`,
        }),
      );
      return;
    }

    if (path === '/api/drive/oauth/exchange' && method === 'POST') {
      this.driveConnected = true;
      await route.fulfill(makeJsonResponse(200, this.getDriveStatusBody()));
      return;
    }

    if (path === '/api/drive/snapshots' && method === 'GET') {
      if (!this.driveConnected) {
        await this.fulfillDriveNotConnected(route);
        return;
      }
      await route.fulfill(makeJsonResponse(200, this.getDriveListBody()));
      return;
    }

    if (path === '/api/drive/snapshots' && method === 'POST') {
      if (!this.driveConnected) {
        await this.fulfillDriveNotConnected(route);
        return;
      }
      const body = req.postDataJSON() as {
        filename: string;
        envelopeJson: string;
        encrypted: boolean;
        exportedAt: string;
        sha256Checksum: string;
      };
      const uploaded = this.processDriveUpload(body);
      await route.fulfill(makeJsonResponse(uploaded.status, uploaded.body));
      return;
    }

    if (path.startsWith('/api/drive/snapshots/') && method === 'GET') {
      if (!this.driveConnected) {
        await this.fulfillDriveNotConnected(route);
        return;
      }
      const fileId = decodeURIComponent(path.slice('/api/drive/snapshots/'.length));
      const found = this.driveSnapshots.find((s) => s.metadata.id === fileId);
      if (found === undefined) {
        await route.fulfill(
          makeJsonResponse(404, {
            error: 'Snapshot was not found.',
            code: 'snapshot_not_found',
          }),
        );
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        headers: { 'Cache-Control': 'no-store' },
        body: found.rawJson,
      });
      return;
    }

    if (path === '/api/drive' && method === 'DELETE') {
      this.driveConnected = false;
      this.driveLastBackupAt = null;
      this.driveLastBackupFileId = null;
      this.driveLastBackupChecksum = null;
      await route.fulfill(makeJsonResponse(200, { connected: false, revokedUpstream: true }));
      return;
    }

    await route.fulfill(makeJsonResponse(404, { error: 'Not Found' }));
  }

  /** Direct Drive upload helper matching `POST /api/drive/snapshots` Zod contract. */
  processDriveUpload(body: {
    filename: string;
    envelopeJson: string;
    encrypted: boolean;
    exportedAt: string;
    sha256Checksum: string;
  }) {
    const header = extractEnvelopeHeaderSummary(body.envelopeJson);
    if (!header.ok) {
      return {
        status: 400 as const,
        body: { error: 'Invalid snapshot envelope header.', code: 'invalid_snapshot' },
      };
    }
    const fileId = `drive-file-${String(this.driveSnapshots.length + 1)}`;
    const sizeBytes = new TextEncoder().encode(body.envelopeJson).byteLength;
    const metadata: DriveSnapshotMetadata = {
      id: fileId,
      name: body.filename,
      sizeBytes,
      createdTime: body.exportedAt,
      modifiedTime: body.exportedAt,
      encrypted: header.encrypted,
      sha256Checksum: header.sha256Checksum,
      schemaVersion: header.schemaVersion,
    };
    this.driveSnapshots.unshift({ metadata, rawJson: body.envelopeJson });
    this.driveLastBackupAt = body.exportedAt;
    this.driveLastBackupFileId = fileId;
    this.driveLastBackupChecksum = header.sha256Checksum;
    return {
      status: 201 as const,
      body: {
        snapshot: metadata,
        status: this.getDriveStatusBody(),
      },
    };
  }

  getDriveListBody() {
    return {
      snapshots: this.driveSnapshots.map((s) => s.metadata),
      folderId: this.driveSnapshots.length > 0 ? 'e2e-folder-id' : null,
    };
  }

  private getDriveStatusBody() {
    return {
      configured: this.driveConfigured,
      connected: this.driveConnected,
      folderName: DRIVE_BACKUP_FOLDER_NAME,
      lastBackupAt: this.driveLastBackupAt,
      lastBackupFileId: this.driveLastBackupFileId,
      lastBackupChecksum: this.driveLastBackupChecksum,
      scope: this.driveConnected ? 'https://www.googleapis.com/auth/drive.file' : null,
    };
  }
}

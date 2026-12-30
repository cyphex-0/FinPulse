import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  auditHeadersContent,
  auditWranglerObservability,
  auditWranglerPublicPlaceholder,
  collectHeadersForPath,
  parseHeadersFile,
  patchBuiltWranglerConfig,
  PLACEHOLDER_D1_DATABASE_ID,
  stripJsoncCommentsAndTrailingCommas,
} from '../../scripts/lib/release-checks.ts';
import {
  driveDisconnectResponseSchema,
  driveListSnapshotsResponseSchema,
  driveUploadSnapshotResponseSchema,
} from '../../src/shared/drive.ts';
import { buildBackupEnvelope } from '../../src/shared/backup/index.ts';
import type { SyncedSnapshotV1 } from '../../src/shared/schema.ts';
import {
  syncPurgeItemsResponseSchema,
  syncPurgeResponseSchema,
  syncPullResponseSchema,
  syncPushResponseSchema,
} from '../../src/shared/sync.ts';
import { MockFinPulseApi } from '../e2e/support/mock-api.ts';
import {
  buildDeterministicStarterRecords,
  makeTransactionRecord,
} from '../e2e/support/seed-builders.ts';
import { createStaticServer } from '../e2e/support/static-server.ts';

const VALID_HEADERS = `
/sw.js
  Cache-Control: no-cache, no-store, must-revalidate

/manifest.webmanifest
  Cache-Control: no-cache, must-revalidate
  Content-Type: application/manifest+json; charset=utf-8

/theme-init.js
  Cache-Control: public, max-age=0, must-revalidate

/
  Cache-Control: no-cache

/index.html
  Cache-Control: no-cache

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Content-Security-Policy: default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; form-action 'self' https://accounts.google.com; frame-ancestors 'none'
`;

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('release-checks & E2E static server', () => {
  it('strips JSONC comments and trailing commas without altering URLs inside strings', () => {
    const raw = `{
      // line comment
      "url": "https://example.invalid//keep",
      "observability": { "enabled": true, /* block */ },
    }`;
    const parsed = JSON.parse(stripJsoncCommentsAndTrailingCommas(raw)) as {
      url: string;
      observability: { enabled: boolean };
    };
    expect(parsed.url).toBe('https://example.invalid//keep');
    expect(parsed.observability.enabled).toBe(true);
  });

  it('catches missing observability traces and non-placeholder D1 database IDs', () => {
    expect(
      auditWranglerObservability({
        observability: { enabled: true, logs: { enabled: true }, traces: { enabled: false } },
      }),
    ).toEqual(['wrangler.jsonc: observability.traces.enabled must be true']);

    expect(
      auditWranglerPublicPlaceholder({
        d1_databases: [{ database_id: '11111111-2222-3333-4444-555555555555' }],
        vars: { ALLOWED_EMAIL: 'oops@example.invalid' },
      }),
    ).toHaveLength(2);

    expect(
      auditWranglerPublicPlaceholder({
        d1_databases: [{ database_id: PLACEHOLDER_D1_DATABASE_ID }],
        vars: {},
      }),
    ).toEqual([]);
  });

  it('validates _headers and flags COOP: same-origin or immutable /sw.js', () => {
    expect(auditHeadersContent('valid', VALID_HEADERS)).toEqual([]);

    const broken = `${VALID_HEADERS}\n  Cross-Origin-Opener-Policy: same-origin\n`;
    const errs = auditHeadersContent('broken', broken);
    expect(errs.some((e) => e.includes('Cross-Origin-Opener-Policy'))).toBe(true);

    const rules = parseHeadersFile(VALID_HEADERS);
    const swHeaders = collectHeadersForPath(rules, '/sw.js');
    expect(swHeaders.get('cache-control')).toEqual(['no-cache, no-store, must-revalidate']);
    expect(swHeaders.get('x-frame-options')).toEqual(['DENY']);
  });

  it('patches built Wrangler artifact D1 binding while rejecting placeholder UUID and bad names', () => {
    const built = JSON.stringify({
      observability: { enabled: true, logs: { enabled: true }, traces: { enabled: true } },
      d1_databases: [
        { binding: 'DB', database_name: 'finpulse-local', database_id: PLACEHOLDER_D1_DATABASE_ID },
      ],
    });

    expect(() =>
      patchBuiltWranglerConfig(built, PLACEHOLDER_D1_DATABASE_ID, 'finpulse-prod'),
    ).toThrow();
    expect(() =>
      patchBuiltWranglerConfig(built, '11111111-2222-3333-4444-555555555555', 'bad name!'),
    ).toThrow();

    const patched = patchBuiltWranglerConfig(
      built,
      '11111111-2222-3333-4444-555555555555',
      'finpulse-prod',
    );
    const parsed = JSON.parse(patched.json) as {
      d1_databases: Array<{ database_id: string; database_name: string }>;
    };
    expect(parsed.d1_databases[0]).toEqual({
      binding: 'DB',
      database_name: 'finpulse-prod',
      database_id: '11111111-2222-3333-4444-555555555555',
    });
  });

  it('serves dist/client with parsed _headers, SPA fallback, and 404 on /api/* and missing /assets/*', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'finpulse-static-'));
    tempDirs.push(dir);
    writeFileSync(join(dir, '_headers'), VALID_HEADERS, 'utf8');
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>FinPulse</title>', 'utf8');
    writeFileSync(join(dir, 'sw.js'), '// sw', 'utf8');

    const server = createStaticServer({ distClientDir: dir });
    await new Promise<void>((resolveListen) => {
      server.listen(0, '127.0.0.1', () => {
        resolveListen();
      });
    });

    try {
      const addr = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${String(addr.port)}`;

      const spaRes = await fetch(`${base}/analytics`);
      expect(spaRes.status).toBe(200);
      expect(spaRes.headers.get('x-frame-options')).toBe('DENY');
      expect(spaRes.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      expect(await spaRes.text()).toContain('FinPulse');

      const swRes = await fetch(`${base}/sw.js`);
      expect(swRes.status).toBe(200);
      expect(swRes.headers.get('cache-control')).toContain('no-store');

      const apiRes = await fetch(`${base}/api/health`);
      expect(apiRes.status).toBe(404);

      const missingAssetRes = await fetch(`${base}/assets/stale-chunk.js`);
      expect(missingAssetRes.status).toBe(404);
    } finally {
      await new Promise<void>((resolveClose) => {
        server.close(() => {
          resolveClose();
        });
      });
    }
  });

  it('produces Zod-valid sync/drive responses and paginates exact table boundaries cleanly', async () => {
    const api = new MockFinPulseApi({ pullPageLimitOverride: 4 });
    const { records, ids } = buildDeterministicStarterRecords();
    const withTx = [
      ...records,
      makeTransactionRecord({
        id: 'tx-boundary-1',
        kind: 'expense',
        date: '2026-12-20',
        totalAmountPaisa: 25000,
        walletId: ids.cashWalletId,
        subCategoryId: ids.foodSubId,
      }),
    ];

    const pushRes = api.processPush(withTx);
    expect(syncPushResponseSchema.parse(pushRes).results).toHaveLength(withTx.length);

    // Idempotent retry must NOT bump server syncSeq
    const seqBeforeRetry = api.getCurrentSeq();
    const retryRes = api.processPush(withTx.slice(0, 2));
    expect(syncPushResponseSchema.parse(retryRes).currentSeq).toBe(seqBeforeRetry);

    // Paginate with limit=4 where (1 appPreferences + 27 categories = 28) ends on an exact page boundary
    let token: string | null = null;
    const collectedIds: string[] = [];
    for (let pageIdx = 0; pageIdx < 20; pageIdx += 1) {
      const url = new URL('http://127.0.0.1:4173/api/sync/pull');
      if (token === null) {
        url.searchParams.set('sinceSeq', '0');
      } else {
        url.searchParams.set('token', token);
      }
      const pullRes = syncPullResponseSchema.parse(api.processPull(url));
      for (const ch of pullRes.changes) {
        collectedIds.push(ch.record.id);
      }
      if (!pullRes.hasMore) {
        break;
      }
      token = pullRes.nextToken;
    }
    expect(collectedIds).toContain(ids.cashWalletId);
    expect(collectedIds).toContain('tx-boundary-1');
    expect(collectedIds).toHaveLength(withTx.length);

    const purgeRes = api.processPurge(30);
    expect(syncPurgeResponseSchema.parse(purgeRes).purgedTotal).toBe(0);

    const purgeItemsRes = api.processPurgeItems([{ table: 'wallets', id: 'missing-id' }]);
    expect(syncPurgeItemsResponseSchema.parse(purgeItemsRes).purgedTotal).toBe(0);

    // Verify Drive upload + list Zod contracts (server derives schemaVersion from envelopeJson)
    const emptySnapshot: SyncedSnapshotV1 = {
      schemaVersion: 1,
      appPreferences: [],
      categories: [],
      wallets: [],
      contacts: [],
      tuitionStudents: [],
      savingsGoals: [],
      monthlyGoals: [],
      recurringRules: [],
      transactions: [],
      transactionSplits: [],
      quickTemplates: [],
      recurringOccurrences: [],
      debtEntries: [],
      categoryReallocations: [],
    };
    const envelope = await buildBackupEnvelope(emptySnapshot, {
      timezone: 'Asia/Dhaka',
      exportedAt: '2026-12-30T08:00:00.000Z',
    });
    const uploaded = api.processDriveUpload({
      filename: 'finpulse-backup-2026-12-30.json',
      envelopeJson: JSON.stringify(envelope),
      encrypted: false,
      exportedAt: envelope.exportedAt,
      sha256Checksum: envelope.sha256Checksum,
    });
    expect(uploaded.status).toBe(201);
    expect(driveUploadSnapshotResponseSchema.parse(uploaded.body).snapshot.schemaVersion).toBe(1);
    expect(driveListSnapshotsResponseSchema.parse(api.getDriveListBody()).snapshots).toHaveLength(
      1,
    );
    expect(
      driveDisconnectResponseSchema.parse({ connected: false, revokedUpstream: true }).connected,
    ).toBe(false);
  });
});

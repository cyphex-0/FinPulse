import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type {
  GoogleAccountsOAuth2,
  GoogleCodeClientConfig,
} from '../../src/client/auth/drive-oauth-types';
import { createFinPulseDb } from '../../src/client/db';
import {
  importBackupFullReplace,
  importBackupMerge,
  inspectBackupFile,
} from '../../src/client/features/backup/backup-service';
import {
  createDriveApiClient,
  DriveApiError,
  type DriveFetchLike,
} from '../../src/client/features/drive/drive-api-client';
import {
  backupNowToDrive,
  computeLatestBackupTimestamp,
  formatSnapshotSize,
  launchDrivePopupAuth,
  launchDriveRedirectAuth,
  mapDriveErrorCodeToMessage,
  parseDriveCallbackParams,
} from '../../src/client/features/drive/drive-backup-service';
import { evaluateInAppReminders } from '../../src/client/features/reminders/reminder-engine';
import { createSyncOutbox } from '../../src/client/sync/outbox';
import { DRIVE_BACKUP_SCOPE, DRIVE_MAX_SNAPSHOT_BYTES } from '../../src/shared/drive';
import { makeSnapshot } from '../unit/accounting-fixtures';

describe('Phase 12 Drive client, backup round-trip, reminder hook & headers audit', () => {
  it('handles popup success, popup_blocked fallback, cancelled, error, and omits prompt=consent unless requested', async () => {
    const configs: GoogleCodeClientConfig[] = [];

    const makeMockOAuth = (
      trigger: (cfg: GoogleCodeClientConfig) => void,
    ): GoogleAccountsOAuth2 => ({
      initCodeClient: (cfg) => {
        configs.push(cfg);
        return {
          requestCode: () => {
            trigger(cfg);
          },
        };
      },
    });

    const ok = await launchDrivePopupAuth(
      makeMockOAuth((cfg) => cfg.callback?.({ code: 'abc-123' })),
      { clientId: 'cid', loginHint: 'user@example.test' },
    );
    expect(ok).toEqual({ status: 'code', code: 'abc-123' });
    expect(configs[0]?.ux_mode).toBe('popup');
    expect(configs[0]?.scope).toBe(DRIVE_BACKUP_SCOPE);
    expect(configs[0]?.include_granted_scopes).toBe(false);
    expect(configs[0]?.prompt).toBeUndefined();

    const blocked = await launchDrivePopupAuth(
      makeMockOAuth((cfg) => cfg.error_callback?.({ type: 'popup_failed_to_open' })),
      { clientId: 'cid' },
    );
    expect(blocked).toEqual({ status: 'popup_blocked' });

    const cancelled = await launchDrivePopupAuth(
      makeMockOAuth((cfg) => cfg.error_callback?.({ type: 'popup_closed' })),
      { clientId: 'cid' },
    );
    expect(cancelled).toEqual({ status: 'cancelled' });

    const denied = await launchDrivePopupAuth(
      makeMockOAuth((cfg) => cfg.callback?.({ error: 'access_denied' })),
      { clientId: 'cid', requireConsent: true },
    );
    expect(denied).toEqual({ status: 'error', code: 'oauth_denied' });
    expect(configs[3]?.prompt).toBe('consent');

    let redirected = false;
    launchDriveRedirectAuth(
      makeMockOAuth((cfg) => {
        redirected = true;
        expect(cfg.ux_mode).toBe('redirect');
        expect(cfg.redirect_uri).toBe('https://finpulse.example.test/api/drive/oauth/callback');
        expect(cfg.state).toBe('signed-state');
        expect(cfg.prompt).toBeUndefined();
      }),
      {
        clientId: 'cid',
        redirectUri: 'https://finpulse.example.test/api/drive/oauth/callback',
        state: 'signed-state',
      },
    );
    expect(redirected).toBe(true);
  });

  it('parses redirect callback query params and maps missing_refresh_token cleanly', () => {
    expect(parseDriveCallbackParams('?section=backups&drive=connected')).toEqual({
      kind: 'connected',
    });
    expect(
      parseDriveCallbackParams('?section=backups&drive=error&code=missing_refresh_token'),
    ).toEqual({
      kind: 'error',
      code: 'missing_refresh_token',
    });
    expect(parseDriveCallbackParams('?section=backups&drive=error&code=raw_inject')).toEqual({
      kind: 'error',
      code: 'invalid_oauth_code',
    });
    expect(mapDriveErrorCodeToMessage('missing_refresh_token')).toContain('Reconnect with Consent');
    expect(formatSnapshotSize(512)).toBe('512\u00a0B');
    expect(formatSnapshotSize(2048)).toBe('2.0\u00a0KB');
  });

  it('rejects Bengali snapshot uploads exceeding exact 15 MiB UTF-8 byte length on the client', async () => {
    const fetchSpy = vi.fn<DriveFetchLike>();
    const api = createDriveApiClient(fetchSpy);
    const hugeBengali = '৳'.repeat(Math.floor(DRIVE_MAX_SNAPSHOT_BYTES / 3) + 10);
    expect(hugeBengali.length).toBeLessThan(DRIVE_MAX_SNAPSHOT_BYTES);

    await expect(
      api.uploadSnapshot({
        filename: 'finpulse-backup-2026-12-30.json',
        envelopeJson: hugeBengali,
        encrypted: false,
        sha256Checksum: 'a'.repeat(64),
        exportedAt: '2026-12-30T10:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      status: 413,
      code: 'snapshot_too_large',
    } satisfies Partial<DriveApiError>);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('aborts streamed snapshot downloads that exceed 15 MiB UTF-8 byte safety limit', async () => {
    const encoder = new TextEncoder();
    let cancelled = false;
    const chunk = encoder.encode('a'.repeat(1024 * 1024));
    let emitted = 0;

    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        emitted += 1;
        if (emitted > 20) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });

    const api = createDriveApiClient(() =>
      Promise.resolve(new Response(hugeStream, { status: 200 })),
    );

    await expect(api.downloadSnapshotText('snap-huge')).rejects.toMatchObject({
      status: 413,
      code: 'snapshot_too_large',
    } satisfies Partial<DriveApiError>);
    expect(cancelled).toBe(true);
  });

  it('round-trips encrypted & unencrypted Drive snapshots verbatim through Phase 11 Merge/Replace engine', async () => {
    const srcDb = createFinPulseDb(`fp-drive-src-${crypto.randomUUID()}`);
    const mergeDb = createFinPulseDb(`fp-drive-merge-${crypto.randomUUID()}`);
    const replaceDb = createFinPulseDb(`fp-drive-replace-${crypto.randomUUID()}`);

    const srcOutbox = createSyncOutbox(srcDb, {
      getDeviceId: () => Promise.resolve('dev-src'),
      now: () => new Date('2026-12-30T09:00:00.000Z'),
    });
    const mergeOutbox = createSyncOutbox(mergeDb, {
      getDeviceId: () => Promise.resolve('dev-merge'),
      now: () => new Date('2026-12-30T10:00:00.000Z'),
    });
    const replaceOutbox = createSyncOutbox(replaceDb, {
      getDeviceId: () => Promise.resolve('dev-replace'),
      now: () => new Date('2026-12-30T10:00:00.000Z'),
    });

    await srcOutbox.putSyncedRecord('wallets', {
      id: 'w-bn',
      name: 'মানিব্যাগ',
      icon: 'wallet',
      color: '#10b981',
      sortOrder: 0,
      isOnBudget: true,
      containerType: 'spending',
      isDefault: true,
      openingBalancePaisa: 45000,
      openingEffectiveDate: '2026-12-01',
      isArchived: false,
    });
    await srcDb.localState.put({
      key: 'pinHashHex',
      value: 'device-local-secret-pin-hash',
      updatedAt: '2026-12-30T09:00:00.000Z',
    });

    const stored = new Map<string, string>();
    const mockApi = createDriveApiClient((url, init) => {
      if (url === '/api/drive/snapshots' && init.method === 'POST') {
        const bodyText = typeof init.body === 'string' ? init.body : '';
        const body = JSON.parse(bodyText) as {
          filename: string;
          envelopeJson: string;
          encrypted: boolean;
          sha256Checksum: string;
          exportedAt: string;
        };
        const fileId = `drive-${String(stored.size + 1)}`;
        stored.set(fileId, body.envelopeJson);
        return Promise.resolve(
          Response.json(
            {
              snapshot: {
                id: fileId,
                name: body.filename,
                sizeBytes: new TextEncoder().encode(body.envelopeJson).byteLength,
                createdTime: body.exportedAt,
                modifiedTime: body.exportedAt,
                encrypted: body.encrypted,
                schemaVersion: 1,
                sha256Checksum: body.sha256Checksum,
              },
              status: {
                configured: true,
                connected: true,
                folderName: 'FinPulse Backups',
                lastBackupAt: body.exportedAt,
                lastBackupFileId: fileId,
                lastBackupChecksum: body.sha256Checksum,
                scope: DRIVE_BACKUP_SCOPE,
              },
            },
            { status: 201 },
          ),
        );
      }
      if (url.startsWith('/api/drive/snapshots/')) {
        const id = decodeURIComponent(url.slice('/api/drive/snapshots/'.length));
        const text = stored.get(id);
        return Promise.resolve(
          text !== undefined
            ? new Response(text, { status: 200 })
            : Response.json({ error: 'Not found', code: 'snapshot_not_found' }, { status: 404 }),
        );
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    // Encrypted snapshot upload & restore (wrong passphrase rejected, right passphrase merges cleanly).
    const encRes = await backupNowToDrive(mockApi, srcDb, {
      timezone: 'Asia/Dhaka',
      localDate: '2026-12-30',
      passphrase: 'strong test phrase ',
      exportedAt: '2026-12-30T09:30:00.000Z',
    });
    expect(encRes.snapshot.encrypted).toBe(true);
    const encRaw = await mockApi.downloadSnapshotText(encRes.snapshot.id);
    expect(encRaw).not.toContain('মানিব্যাগ');
    expect(encRaw).not.toContain('device-local-secret-pin-hash');

    await expect(inspectBackupFile(encRaw, 'wrong')).rejects.toThrow();
    const inspectedEnc = await inspectBackupFile(encRaw, 'strong test phrase ');
    expect(inspectedEnc.status).toBe('ready');
    if (inspectedEnc.status !== 'ready') throw new Error('expected ready');

    const mergeRes = await importBackupMerge(mergeOutbox, mergeDb, inspectedEnc.snapshot);
    expect(mergeRes.insertedCount).toBe(1);
    const mergedWallet = await mergeDb.wallets.get('w-bn');
    expect(mergedWallet?.name).toBe('মানিব্যাগ');
    expect(await mergeDb.localState.get('pinHashHex')).toBeUndefined();

    // Full Replace preserves device-local keys while restoring exact Drive snapshot.
    await replaceDb.localState.put({
      key: 'pinHashHex',
      value: 'keep-this-device-pin',
      updatedAt: '2026-12-30T09:00:00.000Z',
    });
    const plainRes = await backupNowToDrive(mockApi, srcDb, {
      timezone: 'Asia/Dhaka',
      localDate: '2026-12-30',
      exportedAt: '2026-12-30T09:40:00.000Z',
    });
    const plainRaw = await mockApi.downloadSnapshotText(plainRes.snapshot.id);
    const inspectedPlain = await inspectBackupFile(plainRaw);
    expect(inspectedPlain.status).toBe('ready');
    if (inspectedPlain.status !== 'ready') throw new Error('expected ready');

    const replaceRes = await importBackupFullReplace(
      replaceOutbox,
      replaceDb,
      inspectedPlain.snapshot,
    );
    expect(replaceRes.replacedTotal).toBe(1);
    expect((await replaceDb.wallets.get('w-bn'))?.openingBalancePaisa).toBe(45000);
    expect((await replaceDb.localState.get('pinHashHex'))?.value).toBe('keep-this-device-pin');

    await srcDb.delete();
    await mergeDb.delete();
    await replaceDb.delete();
  });

  it('combines local & Drive backup timestamps cleanly for Phase 8 weekly reminder banner', () => {
    expect(computeLatestBackupTimestamp(null, null)).toBeNull();
    expect(computeLatestBackupTimestamp('2026-12-10T00:00:00.000Z', null)).toBe(
      '2026-12-10T00:00:00.000Z',
    );
    expect(
      computeLatestBackupTimestamp('2026-12-10T00:00:00.000Z', '2026-12-28T00:00:00.000Z'),
    ).toBe('2026-12-28T00:00:00.000Z');

    const nowMs = Date.parse('2026-12-30T10:00:00.000Z');
    const staleBanners = evaluateInAppReminders({
      snapshot: makeSnapshot(),
      preferences: null,
      todayLocalDate: '2026-12-30',
      localTimeHHMM: '10:00',
      nowMs,
      dismissals: {},
      backupStatus: {
        lastBackupAt: computeLatestBackupTimestamp(
          '2026-12-01T00:00:00.000Z',
          '2026-12-15T00:00:00.000Z',
        ),
        daysThreshold: 7,
      },
    });
    expect(staleBanners.some((b) => b.kind === 'weekly_backup')).toBe(true);

    const freshDriveBanners = evaluateInAppReminders({
      snapshot: makeSnapshot(),
      preferences: null,
      todayLocalDate: '2026-12-30',
      localTimeHHMM: '10:00',
      nowMs,
      dismissals: {},
      backupStatus: {
        lastBackupAt: computeLatestBackupTimestamp(
          '2026-12-01T00:00:00.000Z',
          '2026-12-28T00:00:00.000Z',
        ),
        daysThreshold: 7,
      },
    });
    expect(freshDriveBanners.some((b) => b.kind === 'weekly_backup')).toBe(false);
  });

  it('verifies public/_headers CSP, non-immutable /theme-init.js, zero COOP same-origin, and external theme script', () => {
    const headersFile = readFileSync(path.resolve('public/_headers'), 'utf8');
    const indexHtml = readFileSync(path.resolve('index.html'), 'utf8');
    const themeScript = readFileSync(path.resolve('public/theme-init.js'), 'utf8');

    expect(headersFile).toContain('X-Content-Type-Options: nosniff');
    expect(headersFile).toContain('Referrer-Policy: strict-origin-when-cross-origin');
    expect(headersFile).toContain('X-Frame-Options: DENY');
    expect(headersFile).toContain("script-src 'self' https://accounts.google.com/gsi/client");
    expect(headersFile).toContain("form-action 'self' https://accounts.google.com");
    expect(headersFile).toContain(
      '/theme-init.js\n  Cache-Control: public, max-age=0, must-revalidate',
    );
    expect(headersFile).not.toContain("script-src 'self' 'unsafe-inline'");
    const activeHeaderLines = headersFile
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith('#'))
      .join('\n');
    expect(activeHeaderLines).not.toMatch(/Cross-Origin-Opener-Policy\s*:\s*same-origin/im);

    expect(indexHtml).toContain('<script src="/theme-init.js"></script>');
    expect(indexHtml).not.toMatch(/<script>(?!<\/script>)/i);
    expect(themeScript).toContain("localStorage.getItem('finpulse:theme')");
  });
});

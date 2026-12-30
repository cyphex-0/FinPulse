/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DRIVE_BACKUP_FOLDER_NAME,
  DRIVE_BACKUP_SCOPE,
  DRIVE_MAX_SNAPSHOT_BYTES,
  DRIVE_OAUTH_CALLBACK_PATH,
  DRIVE_OAUTH_STATE_COOKIE_NAME,
  SYNC_ENTITY_ORDER,
} from '../../src/shared';
import { SESSION_COOKIE_NAME } from '../../src/shared/auth';
import { buildBackupEnvelope } from '../../src/shared/backup';
import { createDefaultPreferences } from '../../src/shared/seeds';
import { signSessionJwt } from '../../src/worker/auth/session';
import { SYNCED_TABLES } from '../../src/worker/db/schema';
import { decryptDriveRefreshToken, encryptDriveRefreshToken } from '../../src/worker/drive/crypto';
import type { DriveFetchFn } from '../../src/worker/drive/google-client';
import { createApp } from '../../src/worker';
import { APP_CONTENT_SECURITY_POLICY } from '../../src/worker/security-headers';

const TEST_ALLOWED_EMAIL = 'owner@example.invalid';
const TEST_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
const TEST_CLIENT_SECRET = 'test-oauth-client-secret-value';
const TEST_JWT_SECRET = 'test-session-jwt-secret-at-least-32-bytes-long!';
const TEST_ENC_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_RAW_REFRESH_TOKEN = 'test-raw-refresh-token-should-never-leak-98765';
const ORIGIN = 'https://finpulse.example.test';
const FIXED_NOW = new Date('2026-12-30T10:00:00.000Z');

function getUrlString(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  return input.url;
}

function makeTestKeyBytes(): Uint8Array {
  const matches = TEST_ENC_KEY_HEX.match(/.{2}/g) ?? [];
  return new Uint8Array(matches.map((h) => Number.parseInt(h, 16)));
}

function makeEnv(overrides: Partial<CloudflareBindings> = {}): CloudflareBindings {
  return {
    ...env,
    ALLOWED_EMAIL: TEST_ALLOWED_EMAIL,
    GOOGLE_CLIENT_ID: TEST_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: TEST_CLIENT_SECRET,
    SESSION_JWT_SECRET: TEST_JWT_SECRET,
    DRIVE_TOKEN_ENCRYPTION_KEY: TEST_ENC_KEY_HEX,
    ASSETS: {
      fetch: () =>
        Promise.resolve(
          new Response('<!doctype html><html><body>FinPulse SPA</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          }),
        ),
    } as unknown as Fetcher,
    ...overrides,
  };
}

async function makeSessionCookie(): Promise<string> {
  const jwt = await signSessionJwt(
    {
      sub: 'sub-owner',
      email: TEST_ALLOWED_EMAIL,
      displayName: 'Owner',
      pictureUrl: null,
    },
    new TextEncoder().encode(TEST_JWT_SECRET),
    FIXED_NOW,
  );
  return `${SESSION_COOKIE_NAME}=${jwt}`;
}

async function makeValidEnvelopeJson(note: string = 'মানিব্যাগ note') {
  const envelope = await buildBackupEnvelope(
    {
      schemaVersion: 1,
      appPreferences: [
        createDefaultPreferences({
          deviceId: 'dev-1',
          nowIso: '2026-12-30T09:00:00.000Z',
        }),
      ],
      categories: [],
      wallets: [
        {
          id: 'w-1',
          name: note,
          icon: 'wallet',
          color: '#10b981',
          sortOrder: 0,
          isOnBudget: true,
          containerType: 'spending',
          isDefault: true,
          openingBalancePaisa: 30000,
          openingEffectiveDate: '2026-12-01',
          isArchived: false,
          createdAt: '2026-12-30T09:00:00.000Z',
          updatedAt: '2026-12-30T09:00:00.000Z',
          deletedAt: null,
          deviceId: 'dev-1',
          syncSeq: 0,
        },
      ],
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
    },
    { timezone: 'Asia/Dhaka', exportedAt: '2026-12-30T09:30:00.000Z' },
  );
  return { envelope, json: JSON.stringify(envelope) };
}

function getSetCookieValue(response: Response, cookieName: string): string | null {
  const all =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('Set-Cookie') ?? ''];
  for (const header of all) {
    if (header.startsWith(`${cookieName}=`)) {
      return header.slice(cookieName.length + 1).split(';')[0] ?? '';
    }
  }
  return null;
}

describe('Phase 12 Google Drive API & Security Headers (workerd + D1)', () => {
  beforeEach(async () => {
    const migrations = (env as unknown as { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
    await applyD1Migrations(env.DB, migrations);
    await env.DB.prepare('DELETE FROM drive_credentials').run();
  });

  it('fails closed with 401 on every /api/drive/* route unauthenticated and emits strict API headers', async () => {
    const app = createApp({ now: () => FIXED_NOW });
    const appEnv = makeEnv();
    const cases: Array<[string, string]> = [
      ['GET', '/api/drive/status'],
      ['POST', '/api/drive/oauth/start'],
      ['POST', '/api/drive/oauth/exchange'],
      ['GET', '/api/drive/oauth/callback?code=abc&state=xyz'],
      ['GET', '/api/drive/snapshots'],
      ['POST', '/api/drive/snapshots'],
      ['GET', '/api/drive/snapshots/file123'],
      ['DELETE', '/api/drive'],
    ];

    for (const [method, path] of cases) {
      const res = await app.request(`${ORIGIN}${path}`, { method }, appEnv);
      expect(res.status, `${method} ${path}`).toBe(401);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
      expect(res.headers.get('X-Frame-Options')).toBe('DENY');
      expect(res.headers.get('Content-Security-Policy')).toBe(
        "default-src 'none'; frame-ancestors 'none'",
      );
      expect(res.headers.get('Cross-Origin-Opener-Policy')).toBeNull();
    }
  });

  it('applies full CSP (with Google redirect form-action, zero COOP same-origin) to SPA fallback HTML', async () => {
    const app = createApp({ now: () => FIXED_NOW });
    const res = await app.request(
      `${ORIGIN}/settings?section=backups`,
      { method: 'GET' },
      makeEnv(),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Security-Policy')).toBe(APP_CONTENT_SECURITY_POLICY);
    expect(res.headers.get('Content-Security-Policy')).toContain(
      "form-action 'self' https://accounts.google.com",
    );
    expect(res.headers.get('Content-Security-Policy')).not.toContain(
      "script-src 'self' 'unsafe-inline'",
    );
    expect(res.headers.get('Cross-Origin-Opener-Policy')).toBeNull();
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
  });

  it('rejects cross-origin mutating Drive requests with 403 and fails closed when secrets missing', async () => {
    const app = createApp({ now: () => FIXED_NOW });
    const cookie = await makeSessionCookie();

    for (const [method, path] of [
      ['POST', '/api/drive/oauth/start'],
      ['POST', '/api/drive/oauth/exchange'],
      ['POST', '/api/drive/snapshots'],
      ['DELETE', '/api/drive'],
    ] as const) {
      const res = await app.request(
        `${ORIGIN}${path}`,
        {
          method,
          headers: { Cookie: cookie, Origin: 'https://evil.example.invalid' },
        },
        makeEnv(),
      );
      expect(res.status, `${method} ${path}`).toBe(403);
    }

    const unconfiguredEnv = makeEnv({
      GOOGLE_CLIENT_SECRET: '',
      DRIVE_TOKEN_ENCRYPTION_KEY: 'too-short',
    });
    const statusRes = await app.request(
      `${ORIGIN}/api/drive/status`,
      { headers: { Cookie: cookie } },
      unconfiguredEnv,
    );
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toMatchObject({ configured: false, connected: false });

    const exchRes = await app.request(
      `${ORIGIN}/api/drive/oauth/exchange`,
      {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: 'auth-code-1' }),
      },
      unconfiguredEnv,
    );
    expect(exchRes.status).toBe(500);
    const bodyText = await exchRes.text();
    expect(bodyText).toContain('drive_not_configured');
    expect(bodyText).not.toContain('too-short');
  });

  it('encrypts refresh token at rest in D1 (random IV, never returned in HTTP) on popup exchange', async () => {
    const mockFetch = vi.fn<DriveFetchFn>((input, init) => {
      expect(getUrlString(input)).toBe('https://oauth2.googleapis.com/token');
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      const form = new URLSearchParams(bodyStr);
      expect(form.get('redirect_uri')).toBe('postmessage');
      expect(form.get('client_secret')).toBe(TEST_CLIENT_SECRET);
      return Promise.resolve(
        Response.json({
          access_token: 'mock-access-token',
          refresh_token: TEST_RAW_REFRESH_TOKEN,
          scope: DRIVE_BACKUP_SCOPE,
        }),
      );
    });

    const app = createApp({ driveFetch: mockFetch, now: () => FIXED_NOW });
    const cookie = await makeSessionCookie();
    const res = await app.request(
      `${ORIGIN}/api/drive/oauth/exchange`,
      {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: 'popup-code-1' }),
      },
      makeEnv(),
    );

    expect(res.status).toBe(200);
    const responseText = await res.text();
    expect(responseText).not.toContain(TEST_RAW_REFRESH_TOKEN);
    expect(responseText).not.toContain('encryptedRefreshToken');
    expect(responseText).not.toContain('encryptionIv');
    expect(JSON.parse(responseText)).toMatchObject({
      configured: true,
      connected: true,
      folderName: DRIVE_BACKUP_FOLDER_NAME,
      scope: DRIVE_BACKUP_SCOPE,
    });

    const row = await env.DB.prepare('SELECT * FROM drive_credentials WHERE id = 1').first<{
      encrypted_refresh_token: string;
      encryption_iv: string;
      scope: string;
      key_version: number;
    }>();
    expect(row).not.toBeNull();
    if (row === null) {
      throw new Error('Expected drive_credentials row.');
    }
    expect(row.encrypted_refresh_token).not.toContain(TEST_RAW_REFRESH_TOKEN);
    expect(row.encryption_iv.length).toBeGreaterThanOrEqual(16);

    const keyBytes = makeTestKeyBytes();
    const roundTripped = await decryptDriveRefreshToken(
      row.encrypted_refresh_token,
      row.encryption_iv,
      keyBytes,
      row.key_version,
      row.scope,
    );
    expect(roundTripped).toBe(TEST_RAW_REFRESH_TOKEN);

    const enc2 = await encryptDriveRefreshToken(
      TEST_RAW_REFRESH_TOKEN,
      keyBytes,
      1,
      DRIVE_BACKUP_SCOPE,
    );
    expect(enc2.encryptionIv).not.toBe(row.encryption_iv);
    expect(enc2.encryptedRefreshToken).not.toBe(row.encrypted_refresh_token);
  });

  it('returns 409 missing_refresh_token on popup exchange and redirects cleanly on callback (clearing state cookie on every exit)', async () => {
    const mockFetch = vi.fn<DriveFetchFn>(() =>
      Promise.resolve(
        Response.json({
          access_token: 'access-no-refresh',
          scope: DRIVE_BACKUP_SCOPE,
        }),
      ),
    );

    const app = createApp({ driveFetch: mockFetch, now: () => FIXED_NOW });
    const cookie = await makeSessionCookie();

    const popupRes = await app.request(
      `${ORIGIN}/api/drive/oauth/exchange`,
      {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: 'popup-no-refresh' }),
      },
      makeEnv(),
    );
    expect(popupRes.status).toBe(409);
    expect(await popupRes.json()).toMatchObject({ code: 'missing_refresh_token' });

    const startRes = await app.request(
      `${ORIGIN}/api/drive/oauth/start`,
      { method: 'POST', headers: { Cookie: cookie, Origin: ORIGIN } },
      makeEnv(),
    );
    expect(startRes.status).toBe(200);
    const stateCookieVal = getSetCookieValue(startRes, DRIVE_OAUTH_STATE_COOKIE_NAME);
    expect(stateCookieVal).not.toBeNull();
    if (stateCookieVal === null) {
      throw new Error('Expected OAuth state cookie.');
    }
    const started: { state: string; redirectUri: string } = await startRes.json();
    expect(started.redirectUri).toBe(`${ORIGIN}${DRIVE_OAUTH_CALLBACK_PATH}`);

    const badStateRes = await app.request(
      `${ORIGIN}${DRIVE_OAUTH_CALLBACK_PATH}?code=x&state=tampered`,
      { headers: { Cookie: `${cookie}; ${DRIVE_OAUTH_STATE_COOKIE_NAME}=${stateCookieVal}` } },
      makeEnv(),
    );
    expect(badStateRes.status).toBe(302);
    expect(badStateRes.headers.get('Location')).toContain('drive=error&code=invalid_oauth_state');
    expect(badStateRes.headers.get('Cache-Control')).toBe('no-store');
    expect(badStateRes.headers.get('Set-Cookie')).toContain('Max-Age=0');

    const deniedRes = await app.request(
      `${ORIGIN}${DRIVE_OAUTH_CALLBACK_PATH}?error=access_denied&state=${encodeURIComponent(started.state)}`,
      { headers: { Cookie: `${cookie}; ${DRIVE_OAUTH_STATE_COOKIE_NAME}=${stateCookieVal}` } },
      makeEnv(),
    );
    expect(deniedRes.status).toBe(302);
    expect(deniedRes.headers.get('Location')).toContain('drive=error&code=oauth_denied');
    expect(deniedRes.headers.get('Cache-Control')).toBe('no-store');
    expect(deniedRes.headers.get('Set-Cookie')).toContain('Max-Age=0');

    const noRefreshCb = await app.request(
      `${ORIGIN}${DRIVE_OAUTH_CALLBACK_PATH}?code=redir-no-refresh&state=${encodeURIComponent(started.state)}`,
      { headers: { Cookie: `${cookie}; ${DRIVE_OAUTH_STATE_COOKIE_NAME}=${stateCookieVal}` } },
      makeEnv(),
    );
    expect(noRefreshCb.status).toBe(302);
    expect(noRefreshCb.headers.get('Location')).toBe(
      '/settings?section=backups&drive=error&code=missing_refresh_token',
    );
    expect(noRefreshCb.headers.get('Cache-Control')).toBe('no-store');
    expect(noRefreshCb.headers.get('Set-Cookie')).toContain('Max-Age=0');

    mockFetch.mockResolvedValueOnce(
      Response.json({
        access_token: 'access-ok',
        refresh_token: TEST_RAW_REFRESH_TOKEN,
        scope: DRIVE_BACKUP_SCOPE,
      }),
    );
    const okCb = await app.request(
      `${ORIGIN}${DRIVE_OAUTH_CALLBACK_PATH}?code=redir-ok&state=${encodeURIComponent(started.state)}`,
      { headers: { Cookie: `${cookie}; ${DRIVE_OAUTH_STATE_COOKIE_NAME}=${stateCookieVal}` } },
      makeEnv(),
    );
    expect(okCb.status).toBe(302);
    expect(okCb.headers.get('Location')).toBe('/settings?section=backups&drive=connected');
    expect(okCb.headers.get('Cache-Control')).toBe('no-store');
    expect(okCb.headers.get('Set-Cookie')).toContain('Max-Age=0');
  });

  it('performs read-only folder discovery on GET /snapshots and :fileId when drive_folder_id is null, never creating on read', async () => {
    const enc = await encryptDriveRefreshToken(
      TEST_RAW_REFRESH_TOKEN,
      makeTestKeyBytes(),
      1,
      DRIVE_BACKUP_SCOPE,
    );
    await env.DB.prepare(
      `INSERT INTO drive_credentials (id, encrypted_refresh_token, encryption_iv, key_version, scope, drive_folder_id, created_at, updated_at)
       VALUES (1, ?, ?, 1, ?, NULL, ?, ?)`,
    )
      .bind(
        enc.encryptedRefreshToken,
        enc.encryptionIv,
        DRIVE_BACKUP_SCOPE,
        FIXED_NOW.toISOString(),
        FIXED_NOW.toISOString(),
      )
      .run();

    const { json: sampleJson } = await makeValidEnvelopeJson();
    const calls: Array<{ method: string; url: string }> = [];
    let folderExistsInDrive = false;

    const mockFetch = vi.fn<DriveFetchFn>((input, init) => {
      const url = getUrlString(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url });

      if (url === 'https://oauth2.googleapis.com/token') {
        return Promise.resolve(Response.json({ access_token: 'mock-at', expires_in: 3600 }));
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?')) {
        if (url.includes('application%2Fvnd.google-apps.folder')) {
          return Promise.resolve(
            Response.json({
              files: folderExistsInDrive
                ? [
                    {
                      id: 'folder-existing-1',
                      name: DRIVE_BACKUP_FOLDER_NAME,
                      mimeType: 'application/vnd.google-apps.folder',
                      trashed: false,
                    },
                  ]
                : [],
            }),
          );
        }
        return Promise.resolve(
          Response.json({
            files: [
              {
                id: 'snap-1',
                name: 'finpulse-backup-2026-12-30.json',
                mimeType: 'application/json',
                size: String(new TextEncoder().encode(sampleJson).byteLength),
                createdTime: '2026-12-30T09:30:00.000Z',
                appProperties: {
                  finpulseFormat: 'finpulse-backup',
                  encrypted: 'false',
                  schemaVersion: '1',
                },
              },
            ],
          }),
        );
      }
      if (url.includes('/folder-existing-1?fields=')) {
        return Promise.resolve(
          Response.json({
            id: 'folder-existing-1',
            name: DRIVE_BACKUP_FOLDER_NAME,
            mimeType: 'application/vnd.google-apps.folder',
            trashed: false,
          }),
        );
      }
      if (url.includes('/snap-1?fields=')) {
        return Promise.resolve(
          Response.json({
            id: 'snap-1',
            name: 'finpulse-backup-2026-12-30.json',
            parents: ['folder-existing-1'],
            size: String(new TextEncoder().encode(sampleJson).byteLength),
            trashed: false,
            appProperties: { finpulseFormat: 'finpulse-backup' },
          }),
        );
      }
      if (url.includes('/snap-1?alt=media')) {
        return Promise.resolve(new Response(sampleJson, { status: 200 }));
      }
      if (url.includes('/other-file?fields=')) {
        return Promise.resolve(
          Response.json({
            id: 'other-file',
            name: 'private-doc.json',
            parents: ['some-other-folder'],
            trashed: false,
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected mock call: ${method} ${url}`));
    });

    const app = createApp({ driveFetch: mockFetch, now: () => FIXED_NOW });
    const cookie = await makeSessionCookie();

    const emptyRes = await app.request(
      `${ORIGIN}/api/drive/snapshots`,
      { headers: { Cookie: cookie } },
      makeEnv(),
    );
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({ snapshots: [], folderId: null });
    expect(calls.some((c) => c.method === 'POST' && c.url.includes('/drive/v3/files'))).toBe(false);

    folderExistsInDrive = true;
    const foundRes = await app.request(
      `${ORIGIN}/api/drive/snapshots`,
      { headers: { Cookie: cookie } },
      makeEnv(),
    );
    expect(foundRes.status).toBe(200);
    const listed: { folderId: string; snapshots: Array<{ id: string }> } = await foundRes.json();
    expect(listed.folderId).toBe('folder-existing-1');
    expect(listed.snapshots.map((s) => s.id)).toEqual(['snap-1']);

    const cached = await env.DB.prepare(
      'SELECT drive_folder_id FROM drive_credentials WHERE id = 1',
    ).first<{ drive_folder_id: string | null }>();
    expect(cached?.drive_folder_id).toBe('folder-existing-1');

    await env.DB.prepare('UPDATE drive_credentials SET drive_folder_id = NULL WHERE id = 1').run();
    const dlRes = await app.request(
      `${ORIGIN}/api/drive/snapshots/snap-1`,
      { headers: { Cookie: cookie } },
      makeEnv(),
    );
    expect(dlRes.status).toBe(200);
    expect(await dlRes.text()).toBe(sampleJson);
    expect(dlRes.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const blockedRes = await app.request(
      `${ORIGIN}/api/drive/snapshots/other-file`,
      { headers: { Cookie: cookie } },
      makeEnv(),
    );
    expect(blockedRes.status).toBe(404);
  });

  it('enforces exact UTF-8 byte cap for Bengali payloads, uploads multipart, handles revoked token (409) & disconnect without killing session', async () => {
    const enc = await encryptDriveRefreshToken(
      TEST_RAW_REFRESH_TOKEN,
      makeTestKeyBytes(),
      1,
      DRIVE_BACKUP_SCOPE,
    );
    await env.DB.prepare(
      `INSERT INTO drive_credentials (id, encrypted_refresh_token, encryption_iv, key_version, scope, drive_folder_id, created_at, updated_at)
       VALUES (1, ?, ?, 1, ?, NULL, ?, ?)`,
    )
      .bind(
        enc.encryptedRefreshToken,
        enc.encryptionIv,
        DRIVE_BACKUP_SCOPE,
        FIXED_NOW.toISOString(),
        FIXED_NOW.toISOString(),
      )
      .run();

    let revokedUpstreamCalled = false;
    let simulateRevoked = false;
    let folderCreated = false;

    const mockFetch = vi.fn<DriveFetchFn>((input, init) => {
      const url = getUrlString(input);
      const method = init?.method ?? 'GET';

      if (url === 'https://oauth2.googleapis.com/token') {
        if (simulateRevoked) {
          return Promise.resolve(Response.json({ error: 'invalid_grant' }, { status: 400 }));
        }
        return Promise.resolve(Response.json({ access_token: 'mock-at', expires_in: 3600 }));
      }
      if (url === 'https://oauth2.googleapis.com/revoke') {
        revokedUpstreamCalled = true;
        return Promise.resolve(new Response(null, { status: 500 }));
      }
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?') && method === 'GET') {
        return Promise.resolve(Response.json({ files: [] }));
      }
      if (
        url.startsWith('https://www.googleapis.com/drive/v3/files?fields=') &&
        method === 'POST'
      ) {
        folderCreated = true;
        return Promise.resolve(
          Response.json({
            id: 'folder-created-1',
            name: DRIVE_BACKUP_FOLDER_NAME,
            mimeType: 'application/vnd.google-apps.folder',
          }),
        );
      }
      if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files') && method === 'POST') {
        return Promise.resolve(
          Response.json({
            id: 'uploaded-1',
            name: 'finpulse-backup-2026-12-30-093000.json',
            mimeType: 'application/json',
            size: '1024',
            createdTime: '2026-12-30T09:30:00.000Z',
            appProperties: {
              finpulseFormat: 'finpulse-backup',
              encrypted: 'false',
              schemaVersion: '1',
            },
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected call: ${method} ${url}`));
    });

    const app = createApp({ driveFetch: mockFetch, now: () => FIXED_NOW });
    const cookie = await makeSessionCookie();
    const { envelope, json: validJson } = await makeValidEnvelopeJson();

    const hugeBengali = '৳'.repeat(Math.floor(DRIVE_MAX_SNAPSHOT_BYTES / 3) + 100);
    expect(hugeBengali.length).toBeLessThan(DRIVE_MAX_SNAPSHOT_BYTES);
    expect(new TextEncoder().encode(hugeBengali).byteLength).toBeGreaterThan(
      DRIVE_MAX_SNAPSHOT_BYTES,
    );

    const oversizeRes = await app.request(
      `${ORIGIN}/api/drive/snapshots`,
      {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          filename: 'finpulse-backup-2026-12-30-093000.json',
          envelopeJson: hugeBengali,
          encrypted: false,
          sha256Checksum: envelope.sha256Checksum,
          exportedAt: envelope.exportedAt,
        }),
      },
      makeEnv(),
    );
    expect(oversizeRes.status).toBe(413);
    expect(await oversizeRes.json()).toMatchObject({ code: 'snapshot_too_large' });

    const uploadRes = await app.request(
      `${ORIGIN}/api/drive/snapshots`,
      {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          filename: 'finpulse-backup-2026-12-30-093000.json',
          envelopeJson: validJson,
          encrypted: false,
          sha256Checksum: envelope.sha256Checksum,
          exportedAt: envelope.exportedAt,
        }),
      },
      makeEnv(),
    );
    expect(uploadRes.status).toBe(201);
    expect(folderCreated).toBe(true);
    const uploadBody = await uploadRes.text();
    expect(uploadBody).not.toContain(TEST_RAW_REFRESH_TOKEN);
    expect(JSON.parse(uploadBody)).toMatchObject({
      snapshot: { id: 'uploaded-1', encrypted: false },
      status: { connected: true, lastBackupChecksum: envelope.sha256Checksum },
    });

    const disconnectRes = await app.request(
      `${ORIGIN}/api/drive`,
      {
        method: 'DELETE',
        headers: { Cookie: cookie, Origin: ORIGIN },
      },
      makeEnv(),
    );
    expect(disconnectRes.status).toBe(200);
    expect(revokedUpstreamCalled).toBe(true);
    expect(await disconnectRes.json()).toEqual({ connected: false, revokedUpstream: false });

    const meRes = await app.request(
      `${ORIGIN}/api/auth/me`,
      { headers: { Cookie: cookie } },
      makeEnv(),
    );
    expect(meRes.status).toBe(200);

    await env.DB.prepare(
      `INSERT INTO drive_credentials (id, encrypted_refresh_token, encryption_iv, key_version, scope, created_at, updated_at)
       VALUES (1, ?, ?, 1, ?, ?, ?)`,
    )
      .bind(
        enc.encryptedRefreshToken,
        enc.encryptionIv,
        DRIVE_BACKUP_SCOPE,
        FIXED_NOW.toISOString(),
        FIXED_NOW.toISOString(),
      )
      .run();
    simulateRevoked = true;
    const revokedRes = await app.request(
      `${ORIGIN}/api/drive/snapshots`,
      { headers: { Cookie: cookie } },
      makeEnv(),
    );
    expect(revokedRes.status).toBe(409);
    expect(await revokedRes.json()).toMatchObject({ code: 'drive_token_revoked' });

    const afterRevokeRow = await env.DB.prepare(
      'SELECT id FROM drive_credentials WHERE id = 1',
    ).first();
    expect(afterRevokeRow).toBeNull();
  });

  it('strictly excludes drive_credentials from Phase 4 sync registry and /api/sync/pull', async () => {
    expect(Object.keys(SYNCED_TABLES)).not.toContain('driveCredentials');
    expect(Object.keys(SYNCED_TABLES)).not.toContain('drive_credentials');
    expect(SYNC_ENTITY_ORDER).not.toContain('driveCredentials');

    const app = createApp({ now: () => FIXED_NOW });
    const cookie = await makeSessionCookie();
    const pullRes = await app.request(
      `${ORIGIN}/api/sync/pull?sinceSeq=0`,
      { headers: { Cookie: cookie } },
      makeEnv(),
    );
    expect(pullRes.status).toBe(200);
    const pullText = await pullRes.text();
    expect(pullText).not.toContain('drive_credentials');
    expect(pullText).not.toContain('encryptedRefreshToken');
  });

  it('returns invalid_oauth_code on invalid exchange body, clears state cookie on callback exception, and handles escaped JSON / chunked upload bounds', async () => {
    const app = createApp({
      driveFetch: () => Promise.reject(new Error('boom-upstream-throw')),
      now: () => FIXED_NOW,
    });
    const cookie = await makeSessionCookie();

    // Invalid exchange payload returns 400 with code: 'invalid_oauth_code'.
    const badExchRes = await app.request(
      `${ORIGIN}/api/drive/oauth/exchange`,
      {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code: '' }),
      },
      makeEnv(),
    );
    expect(badExchRes.status).toBe(400);
    expect(await badExchRes.json()).toMatchObject({ code: 'invalid_oauth_code' });

    // Unexpected throw inside GET /oauth/callback still clears state cookie + no-store.
    const startRes = await app.request(
      `${ORIGIN}/api/drive/oauth/start`,
      { method: 'POST', headers: { Cookie: cookie, Origin: ORIGIN } },
      makeEnv(),
    );
    const stateCookieVal = getSetCookieValue(startRes, DRIVE_OAUTH_STATE_COOKIE_NAME);
    const started: { state: string } = await startRes.json();
    expect(stateCookieVal).not.toBeNull();
    const throwCbRes = await app.request(
      `${ORIGIN}${DRIVE_OAUTH_CALLBACK_PATH}?code=trigger-throw&state=${encodeURIComponent(started.state)}`,
      {
        headers: { Cookie: `${cookie}; ${DRIVE_OAUTH_STATE_COOKIE_NAME}=${stateCookieVal ?? ''}` },
      },
      makeEnv(),
    );
    expect(throwCbRes.status).toBe(302);
    expect(throwCbRes.headers.get('Location')).toBe(
      '/settings?section=backups&drive=error&code=drive_upstream_error',
    );
    expect(throwCbRes.headers.get('Cache-Control')).toBe('no-store');
    expect(throwCbRes.headers.get('Set-Cookie')).toContain('Max-Age=0');

    // Escaped-quote JSON payload whose raw HTTP body exceeds 15 MiB + 64 KiB
    // (but whose decoded `envelopeJson` is < 15 MiB) is NOT falsely rejected with 413.
    const { envelope } = await makeValidEnvelopeJson();
    const escapedFiller = '"'.repeat(4 * 1024 * 1024); // ~8 MiB inside envelopeJson -> ~16 MiB escaped in outer JSON!
    const validUnder15MiB = JSON.stringify({
      ...envelope,
      padding: escapedFiller,
    });
    expect(new TextEncoder().encode(validUnder15MiB).byteLength).toBeLessThan(
      DRIVE_MAX_SNAPSHOT_BYTES,
    );
    const escapedRequestBody = JSON.stringify({
      filename: 'finpulse-backup-2026-12-30-escaped.json',
      envelopeJson: validUnder15MiB,
      encrypted: false,
      sha256Checksum: envelope.sha256Checksum,
      exportedAt: envelope.exportedAt,
    });
    expect(new TextEncoder().encode(escapedRequestBody).byteLength).toBeGreaterThan(
      DRIVE_MAX_SNAPSHOT_BYTES + 64 * 1024,
    );
    const escapedRes = await app.request(
      `${ORIGIN}/api/drive/snapshots`,
      {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: ORIGIN,
          'Content-Type': 'application/json',
        },
        body: escapedRequestBody,
      },
      makeEnv(),
    );
    // Passes size gate and stops at drive_not_connected (409), NOT 413.
    expect(escapedRes.status).toBe(409);
    expect(await escapedRes.json()).toMatchObject({ code: 'drive_not_connected' });

    // Chunked stream exceeding MAX_UPLOAD_REQUEST_BODY_BYTES (no Content-Length) returns 413.
    const oneMiB = new TextEncoder().encode('x'.repeat(1024 * 1024));
    let count = 0;
    const oversizedChunkedBody = new ReadableStream<Uint8Array>({
      pull(controller) {
        count += 1;
        if (count > 34) {
          controller.close();
          return;
        }
        controller.enqueue(oneMiB);
      },
    });
    const chunkedReq = new Request(`${ORIGIN}/api/drive/snapshots`, {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: ORIGIN,
        'Content-Type': 'application/json',
      },
      body: oversizedChunkedBody,
      duplex: 'half',
    } as RequestInit);
    const chunkedRes = await app.request(chunkedReq, undefined, makeEnv());
    expect(chunkedRes.status).toBe(413);
    expect(await chunkedRes.json()).toMatchObject({ code: 'snapshot_too_large' });
  });
});

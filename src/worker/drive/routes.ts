import { zValidator } from '@hono/zod-validator';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  DRIVE_FILE_ID_REGEX,
  DRIVE_MAX_SNAPSHOT_BYTES,
  DRIVE_OAUTH_CALLBACK_PATH,
  DRIVE_OAUTH_REDIRECT_URI_POPUP,
  DRIVE_OAUTH_STATE_COOKIE_NAME,
  DRIVE_OAUTH_STATE_TTL_SECONDS,
  driveOAuthExchangeRequestSchema,
  driveUploadSnapshotRequestSchema,
  extractEnvelopeHeaderSummary,
  getUtf8ByteLength,
  readBoundedUtf8Stream,
  type DriveDisconnectResponse,
  type DriveErrorCode,
  type DriveListSnapshotsResponse,
  type DriveOAuthStartResponse,
  type DriveUploadSnapshotResponse,
} from '../../shared/drive';
import { requireAllowedOrigin, type AppEnv } from '../auth/middleware';
import { resolveCookieSecurity } from '../auth/security';
import { applyApiSecurityHeadersToHeaders } from '../security-headers';
import { validateDriveConfig, type ValidatedDriveConfig } from './config';
import {
  DRIVE_CURRENT_KEY_VERSION,
  deleteDriveCredential,
  getDriveCredentialRow,
  toPublicDriveStatus,
  updateDriveFolderId,
  updateLastDriveBackup,
  upsertDriveCredential,
  type DriveCredentialRow,
} from './credentials-store';
import {
  createSignedOAuthState,
  decryptDriveRefreshToken,
  encryptDriveRefreshToken,
  verifySignedOAuthState,
} from './crypto';
import {
  downloadSnapshotStream,
  exchangeGoogleAuthCode,
  findBackupFolderReadOnly,
  findOrCreateBackupFolder,
  listSnapshotsInFolder,
  refreshGoogleAccessToken,
  revokeGoogleRefreshToken,
  uploadSnapshotMultipart,
  type DriveFetchFn,
} from './google-client';

export interface DriveRoutesOptions {
  driveFetch?: DriveFetchFn;
  now?: () => Date;
}

/**
 * Worst-case outer JSON HTTP wrapper ceiling for a 15 MiB `envelopeJson` string
 * where every quote/backslash could be escaped (`+1` byte per escaped char) plus
 * 64 KiB of wrapper metadata — prevents false 413s on valid near-15 MiB JSON
 * backups while still bounding streamed request body memory.
 */
const MAX_UPLOAD_REQUEST_BODY_BYTES = DRIVE_MAX_SNAPSHOT_BYTES * 2 + 64 * 1024;
const BACKUPS_RETURN_PATH = '/settings?section=backups';

function logInvalidDriveConfig(fields: string[]): void {
  console.error(
    JSON.stringify({
      level: 'error',
      message: 'drive_config_invalid',
      fields,
    }),
  );
}

function clearOAuthStateCookie(c: Context<AppEnv>): void {
  const { secure } = resolveCookieSecurity(c.req.url);
  deleteCookie(c, DRIVE_OAUTH_STATE_COOKIE_NAME, {
    path: DRIVE_OAUTH_CALLBACK_PATH,
    httpOnly: true,
    sameSite: 'Lax',
    secure,
  });
}

function redirectFromOAuthCallback(c: Context<AppEnv>, query: string): Response {
  clearOAuthStateCookie(c);
  c.header('Cache-Control', 'no-store');
  return c.redirect(`${BACKUPS_RETURN_PATH}&${query}`, 302);
}

function errorJson(
  c: Context<AppEnv>,
  status: 400 | 404 | 409 | 413 | 500 | 502,
  code: DriveErrorCode,
  error: string,
): Response {
  return c.json({ error, code }, status);
}

function rejectBadRequest(message: string, code: DriveErrorCode) {
  return (
    result: { success: boolean },
    c: { json: (body: { error: string; code: DriveErrorCode }, status: 400) => Response },
  ) => {
    if (!result.success) {
      return c.json({ error: message, code }, 400);
    }
    return undefined;
  };
}

async function resolveAccessTokenForRequest(
  db: D1Database,
  config: ValidatedDriveConfig,
  fetchFn: DriveFetchFn | undefined,
): Promise<
  | { ok: true; row: DriveCredentialRow; accessToken: string }
  | {
      ok: false;
      status: 409 | 502;
      code: 'drive_not_connected' | 'drive_token_revoked' | 'drive_upstream_error';
      error: string;
    }
> {
  const row = await getDriveCredentialRow(db);
  if (row === null) {
    return {
      ok: false,
      status: 409,
      code: 'drive_not_connected',
      error: 'Google Drive is not connected yet.',
    };
  }

  let refreshToken: string;
  try {
    refreshToken = await decryptDriveRefreshToken(
      row.encryptedRefreshToken,
      row.encryptionIv,
      config.encryptionKeyBytes,
      row.keyVersion,
      row.scope,
    );
  } catch {
    console.error(
      JSON.stringify({
        level: 'error',
        message: 'drive_token_decrypt_failed',
      }),
    );
    await deleteDriveCredential(db);
    return {
      ok: false,
      status: 409,
      code: 'drive_token_revoked',
      error: 'Stored Google Drive connection could not be verified. Reconnect Google Drive.',
    };
  }

  const tokenResult = await refreshGoogleAccessToken({
    refreshToken,
    clientId: config.googleClientId,
    clientSecret: config.googleClientSecret,
    ...(fetchFn !== undefined ? { fetchFn } : {}),
  });

  if (!tokenResult.ok) {
    if (tokenResult.code === 'drive_token_revoked') {
      await deleteDriveCredential(db);
      return {
        ok: false,
        status: 409,
        code: 'drive_token_revoked',
        error: 'Google Drive access was revoked or expired. Reconnect Google Drive to continue.',
      };
    }
    return {
      ok: false,
      status: 502,
      code: 'drive_upstream_error',
      error: 'Could not reach Google Drive right now. Try again shortly.',
    };
  }

  return { ok: true, row, accessToken: tokenResult.accessToken };
}

export function createDriveRoutes(options?: DriveRoutesOptions) {
  const fetchFn = options?.driveFetch;

  return new Hono<AppEnv>()
    .get('/status', async (c) => {
      const configResult = validateDriveConfig(c.env);
      const row = await getDriveCredentialRow(c.env.DB);
      return c.json(toPublicDriveStatus(row, configResult.ok), 200);
    })
    .post('/oauth/start', requireAllowedOrigin, async (c) => {
      const configResult = validateDriveConfig(c.env);
      if (!configResult.ok) {
        logInvalidDriveConfig(configResult.missingOrInvalid);
        return errorJson(
          c,
          500,
          'drive_not_configured',
          'Google Drive backup is not configured on this server.',
        );
      }

      const nowMs = (options?.now?.() ?? new Date()).getTime();
      const state = await createSignedOAuthState(configResult.config.sessionSecretBytes, nowMs);
      const { secure } = resolveCookieSecurity(c.req.url);
      setCookie(c, DRIVE_OAUTH_STATE_COOKIE_NAME, state, {
        path: DRIVE_OAUTH_CALLBACK_PATH,
        httpOnly: true,
        sameSite: 'Lax',
        secure,
        maxAge: DRIVE_OAUTH_STATE_TTL_SECONDS,
      });

      const origin = new URL(c.req.url).origin;
      const payload: DriveOAuthStartResponse = {
        state,
        redirectUri: `${origin}${DRIVE_OAUTH_CALLBACK_PATH}`,
      };
      return c.json(payload, 200);
    })
    .post(
      '/oauth/exchange',
      requireAllowedOrigin,
      zValidator(
        'json',
        driveOAuthExchangeRequestSchema,
        rejectBadRequest('Invalid OAuth authorization code payload.', 'invalid_oauth_code'),
      ),
      async (c) => {
        const configResult = validateDriveConfig(c.env);
        if (!configResult.ok) {
          logInvalidDriveConfig(configResult.missingOrInvalid);
          return errorJson(
            c,
            500,
            'drive_not_configured',
            'Google Drive backup is not configured on this server.',
          );
        }

        const { code } = c.req.valid('json');
        const exchanged = await exchangeGoogleAuthCode({
          code,
          redirectUri: DRIVE_OAUTH_REDIRECT_URI_POPUP,
          clientId: configResult.config.googleClientId,
          clientSecret: configResult.config.googleClientSecret,
          ...(fetchFn !== undefined ? { fetchFn } : {}),
        });

        if (!exchanged.ok) {
          if (exchanged.code === 'missing_refresh_token') {
            return errorJson(
              c,
              409,
              'missing_refresh_token',
              'Google did not return a refresh token. Reconnect with consent to enable 1-tap backups.',
            );
          }
          if (exchanged.code === 'missing_scope') {
            return errorJson(
              c,
              400,
              'missing_scope',
              'Grant the Google Drive file permission (drive.file) to back up snapshots.',
            );
          }
          if (exchanged.code === 'invalid_oauth_code') {
            return errorJson(
              c,
              400,
              'invalid_oauth_code',
              'Google authorization code was invalid or expired. Try connecting again.',
            );
          }
          return errorJson(
            c,
            502,
            'drive_upstream_error',
            'Could not complete Google Drive connection. Try again shortly.',
          );
        }

        const encrypted = await encryptDriveRefreshToken(
          exchanged.refreshToken,
          configResult.config.encryptionKeyBytes,
          DRIVE_CURRENT_KEY_VERSION,
          exchanged.scope,
        );
        const nowIso = (options?.now?.() ?? new Date()).toISOString();
        const saved = await upsertDriveCredential(c.env.DB, {
          encryptedRefreshToken: encrypted.encryptedRefreshToken,
          encryptionIv: encrypted.encryptionIv,
          keyVersion: DRIVE_CURRENT_KEY_VERSION,
          scope: exchanged.scope,
          nowIso,
        });

        return c.json(toPublicDriveStatus(saved, true), 200);
      },
    )
    .get('/oauth/callback', async (c) => {
      try {
        const configResult = validateDriveConfig(c.env);
        if (!configResult.ok) {
          logInvalidDriveConfig(configResult.missingOrInvalid);
          return redirectFromOAuthCallback(c, 'drive=error&code=drive_not_configured');
        }

        const cookieState = getCookie(c, DRIVE_OAUTH_STATE_COOKIE_NAME);
        const queryState = c.req.query('state');
        const nowMs = (options?.now?.() ?? new Date()).getTime();
        const stateValid = await verifySignedOAuthState(
          queryState,
          cookieState,
          configResult.config.sessionSecretBytes,
          nowMs,
        );
        if (!stateValid) {
          return redirectFromOAuthCallback(c, 'drive=error&code=invalid_oauth_state');
        }

        const oauthError = c.req.query('error');
        if (oauthError !== undefined && oauthError.length > 0) {
          return redirectFromOAuthCallback(c, 'drive=error&code=oauth_denied');
        }

        const code = c.req.query('code');
        if (code === undefined || code.length === 0 || code.length > 2048) {
          return redirectFromOAuthCallback(c, 'drive=error&code=invalid_oauth_code');
        }

        const origin = new URL(c.req.url).origin;
        const exchanged = await exchangeGoogleAuthCode({
          code,
          redirectUri: `${origin}${DRIVE_OAUTH_CALLBACK_PATH}`,
          clientId: configResult.config.googleClientId,
          clientSecret: configResult.config.googleClientSecret,
          ...(fetchFn !== undefined ? { fetchFn } : {}),
        });

        if (!exchanged.ok) {
          return redirectFromOAuthCallback(c, `drive=error&code=${exchanged.code}`);
        }

        const encrypted = await encryptDriveRefreshToken(
          exchanged.refreshToken,
          configResult.config.encryptionKeyBytes,
          DRIVE_CURRENT_KEY_VERSION,
          exchanged.scope,
        );
        const nowIso = new Date(nowMs).toISOString();
        await upsertDriveCredential(c.env.DB, {
          encryptedRefreshToken: encrypted.encryptedRefreshToken,
          encryptionIv: encrypted.encryptionIv,
          keyVersion: DRIVE_CURRENT_KEY_VERSION,
          scope: exchanged.scope,
          nowIso,
        });

        return redirectFromOAuthCallback(c, 'drive=connected');
      } catch {
        console.error(
          JSON.stringify({
            level: 'error',
            message: 'drive_oauth_callback_failed',
          }),
        );
        return redirectFromOAuthCallback(c, 'drive=error&code=drive_upstream_error');
      }
    })
    .get('/snapshots', async (c) => {
      const configResult = validateDriveConfig(c.env);
      if (!configResult.ok) {
        logInvalidDriveConfig(configResult.missingOrInvalid);
        return errorJson(
          c,
          500,
          'drive_not_configured',
          'Google Drive backup is not configured on this server.',
        );
      }

      const auth = await resolveAccessTokenForRequest(c.env.DB, configResult.config, fetchFn);
      if (!auth.ok) {
        return errorJson(c, auth.status, auth.code, auth.error);
      }

      const nowIso = (options?.now?.() ?? new Date()).toISOString();
      const folderLookup = await findBackupFolderReadOnly(
        auth.accessToken,
        auth.row.driveFolderId,
        fetchFn,
      );
      if (!folderLookup.ok) {
        return errorJson(
          c,
          502,
          'drive_upstream_error',
          'Could not inspect your FinPulse Backups folder on Google Drive.',
        );
      }
      if (folderLookup.cacheChanged) {
        await updateDriveFolderId(c.env.DB, folderLookup.folderId, nowIso);
      }
      if (folderLookup.folderId === null) {
        const empty: DriveListSnapshotsResponse = { snapshots: [], folderId: null };
        return c.json(empty, 200);
      }

      let listed = await listSnapshotsInFolder(auth.accessToken, folderLookup.folderId, fetchFn);
      let activeFolderId = folderLookup.folderId;
      if (!listed.ok && listed.code === 'folder_not_found') {
        const retryLookup = await findBackupFolderReadOnly(auth.accessToken, null, fetchFn);
        if (!retryLookup.ok) {
          return errorJson(
            c,
            502,
            'drive_upstream_error',
            'Could not list Google Drive snapshots right now.',
          );
        }
        await updateDriveFolderId(c.env.DB, retryLookup.folderId, nowIso);
        if (retryLookup.folderId === null) {
          const empty: DriveListSnapshotsResponse = { snapshots: [], folderId: null };
          return c.json(empty, 200);
        }
        activeFolderId = retryLookup.folderId;
        listed = await listSnapshotsInFolder(auth.accessToken, activeFolderId, fetchFn);
      }

      if (!listed.ok) {
        return errorJson(
          c,
          502,
          'drive_upstream_error',
          'Could not list Google Drive snapshots right now.',
        );
      }

      const response: DriveListSnapshotsResponse = {
        snapshots: listed.snapshots,
        folderId: activeFolderId,
      };
      return c.json(response, 200);
    })
    .post('/snapshots', requireAllowedOrigin, async (c) => {
      const contentLengthHeader = c.req.header('Content-Length');
      if (contentLengthHeader !== undefined) {
        const parsedLength = Number(contentLengthHeader);
        if (Number.isFinite(parsedLength) && parsedLength > MAX_UPLOAD_REQUEST_BODY_BYTES) {
          return errorJson(
            c,
            413,
            'snapshot_too_large',
            'Snapshot exceeds the 15 MiB Google Drive upload limit.',
          );
        }
      }

      const configResult = validateDriveConfig(c.env);
      if (!configResult.ok) {
        logInvalidDriveConfig(configResult.missingOrInvalid);
        return errorJson(
          c,
          500,
          'drive_not_configured',
          'Google Drive backup is not configured on this server.',
        );
      }

      // Bounded stream read guards against chunked/spoofed Content-Length unbounded buffering.
      const bounded = await readBoundedUtf8Stream(c.req.raw.body, MAX_UPLOAD_REQUEST_BODY_BYTES);
      if (!bounded.ok) {
        if (bounded.code === 'too_large') {
          return errorJson(
            c,
            413,
            'snapshot_too_large',
            'Snapshot exceeds the 15 MiB Google Drive upload limit.',
          );
        }
        return errorJson(c, 400, 'invalid_snapshot', 'Invalid Drive snapshot upload payload.');
      }

      let rawJson: unknown;
      try {
        rawJson = JSON.parse(bounded.text) as unknown;
      } catch {
        return errorJson(c, 400, 'invalid_snapshot', 'Invalid Drive snapshot upload payload.');
      }

      const parsedBody = driveUploadSnapshotRequestSchema.safeParse(rawJson);
      if (!parsedBody.success) {
        return errorJson(c, 400, 'invalid_snapshot', 'Invalid Drive snapshot upload payload.');
      }
      const payload = parsedBody.data;

      // Exact UTF-8 byte length check (3-byte Bengali characters can be ~3x UTF-16 `.length`).
      if (getUtf8ByteLength(payload.envelopeJson) > DRIVE_MAX_SNAPSHOT_BYTES) {
        return errorJson(
          c,
          413,
          'snapshot_too_large',
          'Snapshot exceeds the 15 MiB Google Drive upload limit.',
        );
      }

      const header = extractEnvelopeHeaderSummary(payload.envelopeJson);
      if (
        !header.ok ||
        header.encrypted !== payload.encrypted ||
        header.sha256Checksum !== payload.sha256Checksum
      ) {
        return errorJson(
          c,
          400,
          'invalid_snapshot',
          'Snapshot envelope header did not match uploaded metadata.',
        );
      }

      const auth = await resolveAccessTokenForRequest(c.env.DB, configResult.config, fetchFn);
      if (!auth.ok) {
        return errorJson(c, auth.status, auth.code, auth.error);
      }

      const nowIso = (options?.now?.() ?? new Date()).toISOString();
      const uploadToFolder = (folderId: string) =>
        uploadSnapshotMultipart(
          auth.accessToken,
          folderId,
          {
            filename: payload.filename,
            envelopeJson: payload.envelopeJson,
            encrypted: header.encrypted,
            schemaVersion: header.schemaVersion,
            sha256Checksum: header.sha256Checksum,
          },
          fetchFn,
        );

      let folderResult = await findOrCreateBackupFolder(
        auth.accessToken,
        auth.row.driveFolderId,
        fetchFn,
      );
      if (!folderResult.ok) {
        return errorJson(
          c,
          502,
          'drive_upstream_error',
          'Could not find or create the FinPulse Backups folder on Google Drive.',
        );
      }

      let uploadResult = await uploadToFolder(folderResult.folderId);

      // Retry once if cached folder disappeared between lookup and upload.
      if (!uploadResult.ok && uploadResult.code === 'folder_not_found') {
        folderResult = await findOrCreateBackupFolder(auth.accessToken, null, fetchFn);
        if (!folderResult.ok) {
          return errorJson(
            c,
            502,
            'drive_upstream_error',
            'Could not recreate the FinPulse Backups folder on Google Drive.',
          );
        }
        uploadResult = await uploadToFolder(folderResult.folderId);
      }

      if (!uploadResult.ok) {
        return errorJson(
          c,
          502,
          'drive_upstream_error',
          'Could not upload snapshot to Google Drive. Try again shortly.',
        );
      }

      const updatedRow = await updateLastDriveBackup(c.env.DB, {
        folderId: folderResult.folderId,
        fileId: uploadResult.snapshot.id,
        checksum: header.sha256Checksum,
        backedUpAt: payload.exportedAt,
        nowIso,
      });

      const response: DriveUploadSnapshotResponse = {
        snapshot: uploadResult.snapshot,
        status: toPublicDriveStatus(updatedRow, true),
      };
      return c.json(response, 201);
    })
    .get('/snapshots/:fileId', async (c) => {
      const fileId = c.req.param('fileId');
      if (!DRIVE_FILE_ID_REGEX.test(fileId)) {
        return errorJson(c, 400, 'invalid_snapshot', 'Invalid Drive snapshot ID.');
      }

      const configResult = validateDriveConfig(c.env);
      if (!configResult.ok) {
        logInvalidDriveConfig(configResult.missingOrInvalid);
        return errorJson(
          c,
          500,
          'drive_not_configured',
          'Google Drive backup is not configured on this server.',
        );
      }

      const auth = await resolveAccessTokenForRequest(c.env.DB, configResult.config, fetchFn);
      if (!auth.ok) {
        return errorJson(c, auth.status, auth.code, auth.error);
      }

      const nowIso = (options?.now?.() ?? new Date()).toISOString();
      const folderLookup = await findBackupFolderReadOnly(
        auth.accessToken,
        auth.row.driveFolderId,
        fetchFn,
      );
      if (!folderLookup.ok) {
        return errorJson(
          c,
          502,
          'drive_upstream_error',
          'Could not inspect your FinPulse Backups folder on Google Drive.',
        );
      }
      if (folderLookup.cacheChanged) {
        await updateDriveFolderId(c.env.DB, folderLookup.folderId, nowIso);
      }
      if (folderLookup.folderId === null) {
        return errorJson(
          c,
          404,
          'snapshot_not_found',
          'Snapshot was not found in your FinPulse Backups folder.',
        );
      }

      const downloaded = await downloadSnapshotStream(
        auth.accessToken,
        folderLookup.folderId,
        fileId,
        fetchFn,
      );
      if (!downloaded.ok) {
        if (downloaded.code === 'snapshot_not_found') {
          return errorJson(
            c,
            404,
            'snapshot_not_found',
            'Snapshot was not found in your FinPulse Backups folder.',
          );
        }
        if (downloaded.code === 'snapshot_too_large') {
          return errorJson(
            c,
            413,
            'snapshot_too_large',
            'Snapshot exceeds the 15 MiB download limit.',
          );
        }
        return errorJson(
          c,
          502,
          'drive_upstream_error',
          'Could not download snapshot from Google Drive right now.',
        );
      }

      const headers = new Headers({
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${downloaded.filename}"`,
      });
      applyApiSecurityHeadersToHeaders(headers);
      return new Response(downloaded.body, { status: 200, headers });
    })
    .delete('/', requireAllowedOrigin, async (c) => {
      const row = await getDriveCredentialRow(c.env.DB);
      let revokedUpstream = false;

      if (row !== null) {
        const configResult = validateDriveConfig(c.env);
        if (configResult.ok) {
          try {
            const refreshToken = await decryptDriveRefreshToken(
              row.encryptedRefreshToken,
              row.encryptionIv,
              configResult.config.encryptionKeyBytes,
              row.keyVersion,
              row.scope,
            );
            revokedUpstream = await revokeGoogleRefreshToken({
              refreshToken,
              ...(fetchFn !== undefined ? { fetchFn } : {}),
            });
          } catch {
            revokedUpstream = false;
          }
        }
        await deleteDriveCredential(c.env.DB);
      }

      const payload: DriveDisconnectResponse = {
        connected: false,
        revokedUpstream,
      };
      return c.json(payload, 200);
    });
}

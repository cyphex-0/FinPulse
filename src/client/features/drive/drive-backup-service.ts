import {
  DRIVE_BACKUP_SCOPE,
  DRIVE_MAX_SNAPSHOT_BYTES,
  driveErrorCodeSchema,
  getUtf8ByteLength,
  type DriveErrorCode,
  type DriveUploadSnapshotResponse,
} from '../../../shared/drive';
import type { LocalDate } from '../../../shared/calendar';
import type { FinPulseDatabase } from '../../db';
import { exportBackupJson } from '../backup/backup-service';
import { DriveApiError, type DriveApiClient } from './drive-api-client';
import type { GoogleAccountsOAuth2 } from '../../auth/drive-oauth-types';

const driveBackupTimestampListeners = new Set<(iso: string | null) => void>();

export function subscribeToDriveBackupTimestamp(
  listener: (iso: string | null) => void,
): () => void {
  driveBackupTimestampListeners.add(listener);
  return () => {
    driveBackupTimestampListeners.delete(listener);
  };
}

export function notifyDriveBackupTimestamp(iso: string | null): void {
  for (const listener of driveBackupTimestampListeners) {
    listener(iso);
  }
}

/**
 * Combines Phase 11 local backup timestamp and Phase 12 Google Drive backup timestamp
 * so Phase 8's weekly reminder banner clears when either Layer 2 or Layer 3 succeeded recently.
 */
export function computeLatestBackupTimestamp(
  lastLocalBackupAt: string | null,
  lastDriveBackupAt: string | null,
): string | null {
  const localMs = lastLocalBackupAt !== null ? Date.parse(lastLocalBackupAt) : Number.NaN;
  const driveMs = lastDriveBackupAt !== null ? Date.parse(lastDriveBackupAt) : Number.NaN;
  const localValid = Number.isFinite(localMs);
  const driveValid = Number.isFinite(driveMs);

  if (localValid && driveValid) {
    return driveMs >= localMs ? lastDriveBackupAt : lastLocalBackupAt;
  }
  if (driveValid) {
    return lastDriveBackupAt;
  }
  if (localValid) {
    return lastLocalBackupAt;
  }
  return null;
}

export function makeDriveSnapshotFilename(encrypted: boolean, exportedAtIso: string): string {
  const datePart = exportedAtIso.slice(0, 10);
  const timePart = exportedAtIso.slice(11, 19).replaceAll(':', '');
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? datePart : 'snapshot';
  const safeTime = /^\d{6}$/.test(timePart) ? `-${timePart}` : '';
  return encrypted
    ? `finpulse-backup-encrypted-${safeDate}${safeTime}.json`
    : `finpulse-backup-${safeDate}${safeTime}.json`;
}

export function formatSnapshotSize(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) {
    return 'Unknown size';
  }
  if (bytes < 1024) {
    return `${String(bytes)}\u00a0B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb < 10 ? kb.toFixed(1) : String(Math.round(kb))}\u00a0KB`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(2)}\u00a0MB`;
}

/**
 * Builds a complete backup snapshot reusing Phase 11's `exportBackupJson` verbatim
 * (zero duplicate envelope/encryption/checksum format), checks exact UTF-8 byte cap,
 * and uploads it straight into the user's `FinPulse Backups` Google Drive folder.
 */
export async function backupNowToDrive(
  api: DriveApiClient,
  db: FinPulseDatabase,
  options: {
    timezone: string;
    localDate: LocalDate;
    passphrase?: string;
    exportedAt?: string;
  },
): Promise<DriveUploadSnapshotResponse & { recordCount: number }> {
  const built = await exportBackupJson(db, {
    timezone: options.timezone,
    localDate: options.localDate,
    ...(options.passphrase !== undefined ? { passphrase: options.passphrase } : {}),
    ...(options.exportedAt !== undefined ? { exportedAt: options.exportedAt } : {}),
  });

  if (getUtf8ByteLength(built.json) > DRIVE_MAX_SNAPSHOT_BYTES) {
    throw new DriveApiError(
      413,
      'snapshot_too_large',
      'Snapshot exceeds the 15\u00a0MiB Google Drive upload limit. Use local JSON backup export instead.',
    );
  }

  const filename = makeDriveSnapshotFilename(built.envelope.encrypted, built.envelope.exportedAt);
  const uploaded = await api.uploadSnapshot({
    filename,
    envelopeJson: built.json,
    encrypted: built.envelope.encrypted,
    sha256Checksum: built.envelope.sha256Checksum,
    exportedAt: built.envelope.exportedAt,
  });

  notifyDriveBackupTimestamp(uploaded.status.lastBackupAt);
  return {
    ...uploaded,
    recordCount: built.preview.totalRecords,
  };
}

export type DrivePopupAuthResult =
  | { status: 'code'; code: string }
  | { status: 'popup_blocked' }
  | { status: 'cancelled' }
  | { status: 'error'; code: DriveErrorCode };

/**
 * Launches Google Identity Services `initCodeClient` in `ux_mode: 'popup'`
 * (keeps standalone Android/Windows PWA intact). Avoids `prompt: 'consent'` unless
 * explicitly requested after `missing_refresh_token` to preserve 100-live-token headroom.
 */
export function launchDrivePopupAuth(
  oauth2: GoogleAccountsOAuth2,
  options: {
    clientId: string;
    loginHint?: string;
    requireConsent?: boolean;
  },
): Promise<DrivePopupAuthResult> {
  return new Promise<DrivePopupAuthResult>((resolve) => {
    let settled = false;
    const finish = (result: DrivePopupAuthResult) => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };

    const client = oauth2.initCodeClient({
      client_id: options.clientId,
      scope: DRIVE_BACKUP_SCOPE,
      ux_mode: 'popup',
      include_granted_scopes: false,
      ...(options.loginHint !== undefined && options.loginHint.length > 0
        ? { hint: options.loginHint }
        : {}),
      ...(options.requireConsent === true ? { prompt: 'consent' } : {}),
      callback: (response) => {
        if (response.error !== undefined && response.error.length > 0) {
          finish({
            status: 'error',
            code: response.error === 'access_denied' ? 'oauth_denied' : 'invalid_oauth_code',
          });
          return;
        }
        if (response.code !== undefined && response.code.length > 0) {
          finish({ status: 'code', code: response.code });
          return;
        }
        finish({ status: 'error', code: 'invalid_oauth_code' });
      },
      error_callback: (err) => {
        if (err.type === 'popup_failed_to_open') {
          finish({ status: 'popup_blocked' });
          return;
        }
        if (err.type === 'popup_closed') {
          finish({ status: 'cancelled' });
          return;
        }
        finish({ status: 'error', code: 'invalid_oauth_code' });
      },
    });

    client.requestCode();
  });
}

/**
 * Initiates the graceful `ux_mode: 'redirect'` fallback targeting same-origin
 * `GET /api/drive/oauth/callback` with the server-issued HMAC CSRF `state`.
 */
export function launchDriveRedirectAuth(
  oauth2: GoogleAccountsOAuth2,
  options: {
    clientId: string;
    redirectUri: string;
    state: string;
    loginHint?: string;
    requireConsent?: boolean;
  },
): void {
  const client = oauth2.initCodeClient({
    client_id: options.clientId,
    scope: DRIVE_BACKUP_SCOPE,
    ux_mode: 'redirect',
    redirect_uri: options.redirectUri,
    state: options.state,
    include_granted_scopes: false,
    ...(options.loginHint !== undefined && options.loginHint.length > 0
      ? { hint: options.loginHint }
      : {}),
    ...(options.requireConsent === true ? { prompt: 'consent' } : {}),
  });
  client.requestCode();
}

export type DriveCallbackOutcome =
  { kind: 'none' } | { kind: 'connected' } | { kind: 'error'; code: DriveErrorCode };

export function parseDriveCallbackParams(search: string): DriveCallbackOutcome {
  const params = new URLSearchParams(search);
  const drive = params.get('drive');
  if (drive === 'connected') {
    return { kind: 'connected' };
  }
  if (drive === 'error') {
    const parsedCode = driveErrorCodeSchema.safeParse(params.get('code'));
    return {
      kind: 'error',
      code: parsedCode.success ? parsedCode.data : 'invalid_oauth_code',
    };
  }
  return { kind: 'none' };
}

export function mapDriveErrorCodeToMessage(code: DriveErrorCode): string {
  switch (code) {
    case 'drive_not_configured':
      return 'Google Drive backup is not configured on this server yet.';
    case 'drive_not_connected':
      return 'Connect Google Drive before uploading or browsing snapshots.';
    case 'drive_token_revoked':
      return 'Google Drive access was revoked or expired. Reconnect Google Drive to continue.';
    case 'missing_refresh_token':
      return 'Google did not issue a refresh token. Choose “Reconnect with Consent” once to enable 1-tap backups.';
    case 'missing_scope':
      return 'Grant the Google Drive file permission (drive.file) so FinPulse can create FinPulse Backups.';
    case 'invalid_oauth_state':
      return 'OAuth verification expired or did not match. Start the connection again.';
    case 'oauth_denied':
      return 'Google Drive connection was cancelled before granting permission.';
    case 'invalid_oauth_code':
      return 'Google authorization code was invalid or expired. Try connecting again.';
    case 'snapshot_too_large':
      return 'Snapshot exceeds the 15\u00a0MiB Google Drive limit. Export a local JSON backup instead.';
    case 'snapshot_not_found':
      return 'That snapshot could not be found in your FinPulse Backups folder. Refresh the list and try again.';
    case 'invalid_snapshot':
      return 'Snapshot data failed header validation. No data was uploaded.';
    case 'drive_upstream_error':
      return 'Could not reach Google Drive right now. Check your connection and try again.';
  }
}

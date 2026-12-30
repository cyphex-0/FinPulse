import { z } from 'zod';
import {
  DRIVE_APP_PROP_FORMAT,
  DRIVE_BACKUP_FOLDER_NAME,
  DRIVE_FILE_ID_REGEX,
  DRIVE_MAX_SNAPSHOT_BYTES,
  hasDriveFileScope,
  type DriveSnapshotMetadata,
} from '../../shared/drive';

const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_DRIVE_FILES_ENDPOINT = 'https://www.googleapis.com/drive/v3/files';
const GOOGLE_DRIVE_UPLOAD_ENDPOINT =
  'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,createdTime,modifiedTime,appProperties';
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';

const oauthTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
  expires_in: z.number().optional(),
});

const oauthErrorResponseSchema = z.object({
  error: z.string().optional(),
});

const driveFileResourceSchema = z.object({
  id: z.string().regex(DRIVE_FILE_ID_REGEX),
  name: z.string().min(1),
  mimeType: z.string().optional(),
  size: z.string().optional(),
  createdTime: z.string().optional(),
  modifiedTime: z.string().optional(),
  trashed: z.boolean().optional(),
  parents: z.array(z.string()).optional(),
  appProperties: z.record(z.string(), z.string()).optional(),
});

const driveFileListResponseSchema = z.object({
  files: z.array(driveFileResourceSchema).optional(),
});

export type DriveFetchFn = typeof fetch;

function getFetch(fetchFn?: DriveFetchFn): DriveFetchFn {
  return fetchFn ?? globalThis.fetch;
}

function escapeDriveQueryLiteral(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll("'", "\\'");
}

function mapDriveFileToSnapshot(
  file: z.infer<typeof driveFileResourceSchema>,
): DriveSnapshotMetadata {
  const props = file.appProperties ?? {};
  const sizeNum = file.size !== undefined ? Number(file.size) : Number.NaN;
  const schemaVerRaw = props['schemaVersion'];
  const schemaVerNum = schemaVerRaw !== undefined ? Number(schemaVerRaw) : Number.NaN;
  const checksumRaw = props['sha256Checksum'];
  const sha256Checksum =
    checksumRaw !== undefined && /^[0-9a-f]{64}$/.test(checksumRaw) ? checksumRaw : null;

  return {
    id: file.id,
    name: file.name,
    sizeBytes: Number.isSafeInteger(sizeNum) && sizeNum >= 0 ? sizeNum : null,
    createdTime: file.createdTime ?? null,
    modifiedTime: file.modifiedTime ?? null,
    encrypted: props['encrypted'] === 'true' || file.name.includes('-encrypted-'),
    schemaVersion: Number.isInteger(schemaVerNum) && schemaVerNum > 0 ? schemaVerNum : null,
    sha256Checksum,
  };
}

export async function exchangeGoogleAuthCode(input: {
  code: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
  fetchFn?: DriveFetchFn;
}): Promise<
  | { ok: true; refreshToken: string; scope: string }
  | {
      ok: false;
      code:
        'invalid_oauth_code' | 'missing_refresh_token' | 'missing_scope' | 'drive_upstream_error';
    }
> {
  const body = new URLSearchParams({
    code: input.code,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    redirect_uri: input.redirectUri,
    grant_type: 'authorization_code',
  });

  let response: Response;
  try {
    response = await getFetch(input.fetchFn)(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch {
    return { ok: false, code: 'drive_upstream_error' };
  }

  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    return { ok: false, code: 'drive_upstream_error' };
  }

  if (!response.ok) {
    const errParsed = oauthErrorResponseSchema.safeParse(raw);
    if (
      response.status === 400 ||
      response.status === 401 ||
      (errParsed.success && errParsed.data.error === 'invalid_grant')
    ) {
      return { ok: false, code: 'invalid_oauth_code' };
    }
    return { ok: false, code: 'drive_upstream_error' };
  }

  const parsed = oauthTokenResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, code: 'drive_upstream_error' };
  }

  if (!hasDriveFileScope(parsed.data.scope)) {
    return { ok: false, code: 'missing_scope' };
  }

  if (parsed.data.refresh_token === undefined) {
    return { ok: false, code: 'missing_refresh_token' };
  }

  return {
    ok: true,
    refreshToken: parsed.data.refresh_token,
    scope: parsed.data.scope ?? '',
  };
}

export async function refreshGoogleAccessToken(input: {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
  fetchFn?: DriveFetchFn;
}): Promise<
  | { ok: true; accessToken: string }
  | { ok: false; code: 'drive_token_revoked' | 'drive_upstream_error' }
> {
  const body = new URLSearchParams({
    refresh_token: input.refreshToken,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    grant_type: 'refresh_token',
  });

  let response: Response;
  try {
    response = await getFetch(input.fetchFn)(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch {
    return { ok: false, code: 'drive_upstream_error' };
  }

  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    return { ok: false, code: 'drive_upstream_error' };
  }

  if (!response.ok) {
    const errParsed = oauthErrorResponseSchema.safeParse(raw);
    if (errParsed.success && errParsed.data.error === 'invalid_grant') {
      return { ok: false, code: 'drive_token_revoked' };
    }
    return { ok: false, code: 'drive_upstream_error' };
  }

  const parsed = oauthTokenResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, code: 'drive_upstream_error' };
  }

  return { ok: true, accessToken: parsed.data.access_token };
}

/**
 * Best-effort upstream refresh-token revocation. Always resolves cleanly to boolean
 * so local disconnect can never be blocked by upstream errors or already-revoked tokens.
 */
export async function revokeGoogleRefreshToken(input: {
  refreshToken: string;
  fetchFn?: DriveFetchFn;
}): Promise<boolean> {
  const body = new URLSearchParams({ token: input.refreshToken });
  try {
    const response = await getFetch(input.fetchFn)(GOOGLE_REVOKE_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Read-only lookup for an existing visible `FinPulse Backups` folder.
 * Validates cached `folderId` if provided; otherwise searches Drive without creating.
 */
export async function findBackupFolderReadOnly(
  accessToken: string,
  cachedFolderId: string | null,
  fetchFn?: DriveFetchFn,
): Promise<
  | { ok: true; folderId: string | null; cacheChanged: boolean }
  | { ok: false; code: 'drive_upstream_error' }
> {
  const f = getFetch(fetchFn);
  const authHeader = { Authorization: `Bearer ${accessToken}` };

  if (cachedFolderId !== null && DRIVE_FILE_ID_REGEX.test(cachedFolderId)) {
    try {
      const checkRes = await f(
        `${GOOGLE_DRIVE_FILES_ENDPOINT}/${encodeURIComponent(cachedFolderId)}?fields=id,name,mimeType,trashed`,
        { method: 'GET', headers: authHeader },
      );
      if (checkRes.ok) {
        const meta = driveFileResourceSchema.safeParse(await checkRes.json());
        if (meta.success && meta.data.trashed !== true && meta.data.mimeType === FOLDER_MIME_TYPE) {
          return { ok: true, folderId: meta.data.id, cacheChanged: false };
        }
      } else if (checkRes.status !== 404) {
        return { ok: false, code: 'drive_upstream_error' };
      }
    } catch {
      return { ok: false, code: 'drive_upstream_error' };
    }
  }

  const query = `name = '${escapeDriveQueryLiteral(DRIVE_BACKUP_FOLDER_NAME)}' and mimeType = '${FOLDER_MIME_TYPE}' and trashed = false`;
  const params = new URLSearchParams({
    q: query,
    spaces: 'drive',
    pageSize: '10',
    fields: 'files(id,name,mimeType,trashed)',
  });

  try {
    const searchRes = await f(`${GOOGLE_DRIVE_FILES_ENDPOINT}?${params.toString()}`, {
      method: 'GET',
      headers: authHeader,
    });
    if (!searchRes.ok) {
      return { ok: false, code: 'drive_upstream_error' };
    }
    const parsed = driveFileListResponseSchema.safeParse(await searchRes.json());
    if (!parsed.success) {
      return { ok: false, code: 'drive_upstream_error' };
    }
    const found = parsed.data.files?.find(
      (file) => file.trashed !== true && file.mimeType === FOLDER_MIME_TYPE,
    );
    const nextFolderId = found?.id ?? null;
    return { ok: true, folderId: nextFolderId, cacheChanged: nextFolderId !== cachedFolderId };
  } catch {
    return { ok: false, code: 'drive_upstream_error' };
  }
}

export async function findOrCreateBackupFolder(
  accessToken: string,
  cachedFolderId: string | null,
  fetchFn?: DriveFetchFn,
): Promise<{ ok: true; folderId: string } | { ok: false; code: 'drive_upstream_error' }> {
  const existing = await findBackupFolderReadOnly(accessToken, cachedFolderId, fetchFn);
  if (!existing.ok) {
    return existing;
  }
  if (existing.folderId !== null) {
    return { ok: true, folderId: existing.folderId };
  }

  try {
    const createRes = await getFetch(fetchFn)(
      `${GOOGLE_DRIVE_FILES_ENDPOINT}?fields=id,name,mimeType`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: DRIVE_BACKUP_FOLDER_NAME,
          mimeType: FOLDER_MIME_TYPE,
        }),
      },
    );
    if (!createRes.ok) {
      return { ok: false, code: 'drive_upstream_error' };
    }
    const parsed = driveFileResourceSchema.safeParse(await createRes.json());
    if (!parsed.success) {
      return { ok: false, code: 'drive_upstream_error' };
    }
    return { ok: true, folderId: parsed.data.id };
  } catch {
    return { ok: false, code: 'drive_upstream_error' };
  }
}

export async function listSnapshotsInFolder(
  accessToken: string,
  folderId: string,
  fetchFn?: DriveFetchFn,
): Promise<
  | { ok: true; snapshots: DriveSnapshotMetadata[] }
  | { ok: false; code: 'drive_upstream_error' | 'folder_not_found' }
> {
  const query = `'${escapeDriveQueryLiteral(folderId)}' in parents and trashed = false and mimeType = 'application/json'`;
  const params = new URLSearchParams({
    q: query,
    orderBy: 'createdTime desc',
    pageSize: '50',
    fields: 'files(id,name,mimeType,size,createdTime,modifiedTime,trashed,appProperties)',
  });

  try {
    const res = await getFetch(fetchFn)(`${GOOGLE_DRIVE_FILES_ENDPOINT}?${params.toString()}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 404) {
      return { ok: false, code: 'folder_not_found' };
    }
    if (!res.ok) {
      return { ok: false, code: 'drive_upstream_error' };
    }
    const parsed = driveFileListResponseSchema.safeParse(await res.json());
    if (!parsed.success) {
      return { ok: false, code: 'drive_upstream_error' };
    }
    const snapshots = (parsed.data.files ?? [])
      .filter(
        (file) =>
          file.trashed !== true &&
          (file.appProperties?.['finpulseFormat'] === DRIVE_APP_PROP_FORMAT ||
            file.name.startsWith('finpulse-backup-')),
      )
      .map(mapDriveFileToSnapshot);
    return { ok: true, snapshots };
  } catch {
    return { ok: false, code: 'drive_upstream_error' };
  }
}

export async function uploadSnapshotMultipart(
  accessToken: string,
  folderId: string,
  input: {
    filename: string;
    envelopeJson: string;
    encrypted: boolean;
    schemaVersion: number;
    sha256Checksum: string;
  },
  fetchFn?: DriveFetchFn,
): Promise<
  | { ok: true; snapshot: DriveSnapshotMetadata }
  | { ok: false; code: 'folder_not_found' | 'drive_upstream_error' }
> {
  const boundary = `finpulse-${crypto.randomUUID()}`;
  const metadata = JSON.stringify({
    name: input.filename,
    mimeType: 'application/json',
    parents: [folderId],
    appProperties: {
      finpulseFormat: DRIVE_APP_PROP_FORMAT,
      encrypted: input.encrypted ? 'true' : 'false',
      schemaVersion: String(input.schemaVersion),
      sha256Checksum: input.sha256Checksum,
    },
  });

  const body =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${input.envelopeJson}\r\n` +
    `--${boundary}--\r\n`;

  try {
    const res = await getFetch(fetchFn)(GOOGLE_DRIVE_UPLOAD_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });
    if (res.status === 404) {
      return { ok: false, code: 'folder_not_found' };
    }
    if (!res.ok) {
      return { ok: false, code: 'drive_upstream_error' };
    }
    const parsed = driveFileResourceSchema.safeParse(await res.json());
    if (!parsed.success) {
      return { ok: false, code: 'drive_upstream_error' };
    }
    return { ok: true, snapshot: mapDriveFileToSnapshot(parsed.data) };
  } catch {
    return { ok: false, code: 'drive_upstream_error' };
  }
}

/**
 * Verifies the requested file lives inside the user's `FinPulse Backups` folder
 * (preventing arbitrary Drive file proxy access) and streams `response.body`
 * directly without buffering in Worker memory.
 */
export async function downloadSnapshotStream(
  accessToken: string,
  folderId: string,
  fileId: string,
  fetchFn?: DriveFetchFn,
): Promise<
  | { ok: true; body: ReadableStream; filename: string }
  | { ok: false; code: 'snapshot_not_found' | 'snapshot_too_large' | 'drive_upstream_error' }
> {
  const f = getFetch(fetchFn);
  const authHeader = { Authorization: `Bearer ${accessToken}` };

  try {
    const metaRes = await f(
      `${GOOGLE_DRIVE_FILES_ENDPOINT}/${encodeURIComponent(fileId)}?fields=id,name,parents,size,trashed,appProperties`,
      { method: 'GET', headers: authHeader },
    );
    if (metaRes.status === 404) {
      return { ok: false, code: 'snapshot_not_found' };
    }
    if (!metaRes.ok) {
      return { ok: false, code: 'drive_upstream_error' };
    }
    const meta = driveFileResourceSchema.safeParse(await metaRes.json());
    if (
      !meta.success ||
      meta.data.trashed === true ||
      !(meta.data.parents?.includes(folderId) ?? false) ||
      (meta.data.appProperties?.['finpulseFormat'] !== DRIVE_APP_PROP_FORMAT &&
        !meta.data.name.startsWith('finpulse-backup-'))
    ) {
      return { ok: false, code: 'snapshot_not_found' };
    }
    const sizeNum = meta.data.size !== undefined ? Number(meta.data.size) : 0;
    if (Number.isFinite(sizeNum) && sizeNum > DRIVE_MAX_SNAPSHOT_BYTES) {
      return { ok: false, code: 'snapshot_too_large' };
    }

    const mediaRes = await f(
      `${GOOGLE_DRIVE_FILES_ENDPOINT}/${encodeURIComponent(fileId)}?alt=media`,
      { method: 'GET', headers: authHeader },
    );
    if (mediaRes.status === 404) {
      return { ok: false, code: 'snapshot_not_found' };
    }
    if (!mediaRes.ok || mediaRes.body === null) {
      return { ok: false, code: 'drive_upstream_error' };
    }
    const mediaLengthHeader = mediaRes.headers.get('Content-Length');
    if (mediaLengthHeader !== null) {
      const mediaLen = Number(mediaLengthHeader);
      if (Number.isFinite(mediaLen) && mediaLen > DRIVE_MAX_SNAPSHOT_BYTES) {
        return { ok: false, code: 'snapshot_too_large' };
      }
    }

    const safeName = meta.data.name.replace(/[^A-Za-z0-9._-]/g, '_');
    return { ok: true, body: mediaRes.body, filename: safeName };
  } catch {
    return { ok: false, code: 'drive_upstream_error' };
  }
}

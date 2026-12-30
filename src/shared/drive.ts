import { z } from 'zod';
import { BACKUP_ENVELOPE_SCHEMA_VERSION, BACKUP_FORMAT } from './backup/envelope';
import { isoUtcSchema } from './schema';

export const DRIVE_BACKUP_SCOPE = 'https://www.googleapis.com/auth/drive.file' as const;
export const DRIVE_BACKUP_FOLDER_NAME = 'FinPulse Backups' as const;
export const DRIVE_OAUTH_REDIRECT_URI_POPUP = 'postmessage' as const;
export const DRIVE_OAUTH_CALLBACK_PATH = '/api/drive/oauth/callback' as const;
export const DRIVE_OAUTH_STATE_COOKIE_NAME = 'finpulse_drive_oauth_state' as const;
export const DRIVE_OAUTH_STATE_TTL_SECONDS = 600 as const;

/**
 * 15 MiB UTF-8 byte cap for Drive snapshots traversing the Cloudflare Worker
 * (protects the 128 MB Worker memory limit; offline local files retain Phase 11's 25 MB cap).
 */
export const DRIVE_MAX_SNAPSHOT_BYTES = 15 * 1024 * 1024;

export const DRIVE_FILE_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
export const DRIVE_APP_PROP_FORMAT = BACKUP_FORMAT;
export const DRIVE_SAFE_FILENAME_REGEX = /^[A-Za-z0-9._-]{1,128}\.json$/;

const sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/, {
  error: 'Expected a 64-character lowercase SHA-256 hex digest.',
});

export const driveErrorCodeSchema = z.enum([
  'drive_not_configured',
  'drive_not_connected',
  'drive_token_revoked',
  'missing_refresh_token',
  'missing_scope',
  'invalid_oauth_code',
  'invalid_oauth_state',
  'oauth_denied',
  'snapshot_too_large',
  'snapshot_not_found',
  'invalid_snapshot',
  'drive_upstream_error',
]);

export type DriveErrorCode = z.infer<typeof driveErrorCodeSchema>;

export const driveStatusResponseSchema = z.object({
  configured: z.boolean(),
  connected: z.boolean(),
  folderName: z.string().min(1),
  lastBackupAt: isoUtcSchema.nullable(),
  lastBackupFileId: z.string().nullable(),
  lastBackupChecksum: sha256HexSchema.nullable(),
  scope: z.string().nullable(),
});

export type DriveStatusResponse = z.infer<typeof driveStatusResponseSchema>;

export const driveOAuthStartResponseSchema = z.object({
  state: z.string().min(16).max(512),
  redirectUri: z.string().min(1).max(512),
});

export type DriveOAuthStartResponse = z.infer<typeof driveOAuthStartResponseSchema>;

export const driveOAuthExchangeRequestSchema = z.object({
  code: z.string().min(1).max(2048),
});

export type DriveOAuthExchangeRequest = z.infer<typeof driveOAuthExchangeRequestSchema>;

export const driveSnapshotMetadataSchema = z.object({
  id: z.string().regex(DRIVE_FILE_ID_REGEX, { error: 'Invalid Drive file ID.' }),
  name: z.string().min(1).max(256),
  sizeBytes: z.number().int().nonnegative().nullable(),
  createdTime: z.string().nullable(),
  modifiedTime: z.string().nullable(),
  encrypted: z.boolean(),
  schemaVersion: z.number().int().positive().nullable(),
  sha256Checksum: sha256HexSchema.nullable(),
});

export type DriveSnapshotMetadata = z.infer<typeof driveSnapshotMetadataSchema>;

export const driveListSnapshotsResponseSchema = z.object({
  snapshots: z.array(driveSnapshotMetadataSchema),
  folderId: z.string().regex(DRIVE_FILE_ID_REGEX, { error: 'Invalid Drive folder ID.' }).nullable(),
});

export type DriveListSnapshotsResponse = z.infer<typeof driveListSnapshotsResponseSchema>;

export const driveUploadSnapshotRequestSchema = z.object({
  filename: z.string().regex(DRIVE_SAFE_FILENAME_REGEX, {
    error: 'Filename must be a safe .json basename.',
  }),
  envelopeJson: z.string().min(2),
  encrypted: z.boolean(),
  sha256Checksum: sha256HexSchema,
  exportedAt: isoUtcSchema,
});

export type DriveUploadSnapshotRequest = z.infer<typeof driveUploadSnapshotRequestSchema>;

export const driveUploadSnapshotResponseSchema = z.object({
  snapshot: driveSnapshotMetadataSchema,
  status: driveStatusResponseSchema,
});

export type DriveUploadSnapshotResponse = z.infer<typeof driveUploadSnapshotResponseSchema>;

export const driveDisconnectResponseSchema = z.object({
  connected: z.literal(false),
  revokedUpstream: z.boolean(),
});

export type DriveDisconnectResponse = z.infer<typeof driveDisconnectResponseSchema>;

const UTF8_ENCODER = new TextEncoder();

/**
 * Exact UTF-8 byte length check (critical for 3-byte Bengali characters, where
 * UTF-8 bytes can be up to ~3x JavaScript UTF-16 `.length`).
 */
export function getUtf8ByteLength(text: string): number {
  return UTF8_ENCODER.encode(text).byteLength;
}

export function hasDriveFileScope(scopeString: string | undefined | null): boolean {
  if (typeof scopeString !== 'string' || scopeString.trim().length === 0) {
    return false;
  }
  const scopes = scopeString.trim().split(/\s+/);
  return scopes.includes(DRIVE_BACKUP_SCOPE);
}

/**
 * Streams a UTF-8 response/request body while enforcing an exact byte ceiling
 * (cancels the reader immediately once exceeded to avoid unbounded RAM buffering).
 */
export async function readBoundedUtf8Stream(
  body: ReadableStream | null,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; code: 'too_large' | 'invalid_utf8' }> {
  if (body === null) {
    return { ok: true, text: '' };
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    for (;;) {
      const readResult = (await reader.read()) as { done: boolean; value?: Uint8Array };
      if (readResult.done) {
        break;
      }
      const chunk = readResult.value;
      if (chunk === undefined || chunk.byteLength === 0) {
        continue;
      }
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {
          // Ignore cancel errors on already-closing streams.
        });
        return { ok: false, code: 'too_large' };
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(combined) };
  } catch {
    return { ok: false, code: 'invalid_utf8' };
  }
}

/**
 * Safely inspects a JSON backup envelope's non-secret header metadata without
 * decrypting encrypted payloads or re-implementing Phase 11's full validation.
 */
export function extractEnvelopeHeaderSummary(
  envelopeJson: string,
): { ok: true; encrypted: boolean; schemaVersion: number; sha256Checksum: string } | { ok: false } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(envelopeJson) as unknown;
  } catch {
    return { ok: false };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false };
  }
  const obj = parsed as Record<string, unknown>;
  if (
    obj['format'] !== BACKUP_FORMAT ||
    typeof obj['schemaVersion'] !== 'number' ||
    !Number.isInteger(obj['schemaVersion']) ||
    obj['schemaVersion'] !== BACKUP_ENVELOPE_SCHEMA_VERSION ||
    typeof obj['encrypted'] !== 'boolean' ||
    typeof obj['sha256Checksum'] !== 'string'
  ) {
    return { ok: false };
  }
  const checksumCheck = sha256HexSchema.safeParse(obj['sha256Checksum']);
  if (!checksumCheck.success) {
    return { ok: false };
  }
  return {
    ok: true,
    encrypted: obj['encrypted'],
    schemaVersion: obj['schemaVersion'],
    sha256Checksum: checksumCheck.data,
  };
}

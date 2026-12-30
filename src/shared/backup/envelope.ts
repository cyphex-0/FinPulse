import { z } from 'zod';
import { SCHEMA_VERSION } from '../constants';
import {
  isoUtcSchema,
  syncedSnapshotV1Schema,
  timeZoneSchema,
  validateCategoryDepth,
  validateSplitGroup,
  type SyncedSnapshotV1,
  type TransactionSplit,
} from '../schema';
import { normalizeUtcIso } from '../sync';
import {
  BACKUP_MAX_PBKDF2_ITERATIONS,
  BACKUP_MIN_PBKDF2_ITERATIONS,
  BackupError,
  canonicalizeJson,
  computeSha256Hex,
  constantTimeEqualHex,
  decryptBackupPayload,
  encryptBackupPayload,
  type EncryptedBackupPayload,
} from './crypto';
import { buildBackupPreview, type BackupPreviewSummary } from './preview';

export const BACKUP_FORMAT = 'finpulse-backup' as const;
export const BACKUP_ENVELOPE_SCHEMA_VERSION = SCHEMA_VERSION;
export const BACKUP_MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB hard cap before JSON.parse

const sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/, {
  error: 'Expected a 64-character lowercase SHA-256 hex digest.',
});

export const encryptedBackupPayloadSchema = z.object({
  kdf: z.literal('PBKDF2-SHA256'),
  iterations: z.number().int().min(BACKUP_MIN_PBKDF2_ITERATIONS).max(BACKUP_MAX_PBKDF2_ITERATIONS),
  cipher: z.literal('AES-256-GCM'),
  saltBase64: z.string().min(12).max(256),
  ivBase64: z.string().min(12).max(64),
  ciphertextBase64: z.string().min(16),
});

const backupEnvelopeBaseSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(BACKUP_ENVELOPE_SCHEMA_VERSION),
  exportedAt: isoUtcSchema,
  timezone: timeZoneSchema,
  sha256Checksum: sha256HexSchema,
});

export const unencryptedBackupEnvelopeSchema = backupEnvelopeBaseSchema.extend({
  encrypted: z.literal(false),
  payload: syncedSnapshotV1Schema,
});

export const encryptedBackupEnvelopeSchema = backupEnvelopeBaseSchema.extend({
  encrypted: z.literal(true),
  payload: encryptedBackupPayloadSchema,
});

export const backupEnvelopeSchema = z.discriminatedUnion('encrypted', [
  unencryptedBackupEnvelopeSchema,
  encryptedBackupEnvelopeSchema,
]);

export type BackupEnvelope = z.infer<typeof backupEnvelopeSchema>;

export interface BuildBackupEnvelopeOptions {
  timezone: string;
  exportedAt?: string;
  passphrase?: string;
  iterations?: number;
}

export interface VerifyAndDecodeOptions {
  passphrase?: string;
}

export interface DecodedBackup {
  envelope: BackupEnvelope;
  snapshot: SyncedSnapshotV1;
  preview: BackupPreviewSummary;
}

const TEXT_ENCODER = new TextEncoder();

function buildEnvelopeAad(meta: {
  schemaVersion: number;
  exportedAt: string;
  timezone: string;
  sha256Checksum: string;
}): string {
  return `${BACKUP_FORMAT}:v${String(meta.schemaVersion)}:${meta.exportedAt}:${meta.timezone}:${meta.sha256Checksum}`;
}

/**
 * Validates that intra-snapshot categories respect the 2-level hierarchy invariant
 * and that unique tuple constraints hold across the snapshot before any local write.
 */
export function validateSnapshotIntegrity(snapshot: SyncedSnapshotV1): void {
  const categoryById = new Map(snapshot.categories.map((c) => [c.id, c]));
  for (const category of snapshot.categories) {
    if (category.parentId !== null) {
      const check = validateCategoryDepth(category.parentId, categoryById);
      if (!check.ok) {
        throw new BackupError(
          'INVALID_PAYLOAD',
          check.error ?? 'Backup contains an invalid category hierarchy.',
        );
      }
    }
  }

  const seenMonthKeys = new Set<string>();
  for (const goal of snapshot.monthlyGoals) {
    if (seenMonthKeys.has(goal.monthKey)) {
      throw new BackupError(
        'INVALID_PAYLOAD',
        `Backup contains duplicate monthly goals for ${goal.monthKey}.`,
      );
    }
    seenMonthKeys.add(goal.monthKey);
  }

  const seenOccurrences = new Map<string, Set<string>>();
  for (const occ of snapshot.recurringOccurrences) {
    let cycles = seenOccurrences.get(occ.ruleId);
    if (cycles === undefined) {
      cycles = new Set<string>();
      seenOccurrences.set(occ.ruleId, cycles);
    }
    if (cycles.has(occ.cycleKey)) {
      throw new BackupError(
        'INVALID_PAYLOAD',
        'Backup contains duplicate recurring bill occurrences.',
      );
    }
    cycles.add(occ.cycleKey);
  }

  const seenTxCycles = new Map<string, Set<string>>();
  const splitsByTxId = new Map<string, TransactionSplit[]>();
  for (const sp of snapshot.transactionSplits) {
    const list = splitsByTxId.get(sp.transactionId);
    if (list !== undefined) {
      list.push(sp);
    } else {
      splitsByTxId.set(sp.transactionId, [sp]);
    }
  }
  for (const tx of snapshot.transactions) {
    if (tx.recurringRuleId !== null && tx.recurringCycleKey !== null) {
      let cycles = seenTxCycles.get(tx.recurringRuleId);
      if (cycles === undefined) {
        cycles = new Set<string>();
        seenTxCycles.set(tx.recurringRuleId, cycles);
      }
      if (cycles.has(tx.recurringCycleKey)) {
        throw new BackupError(
          'INVALID_PAYLOAD',
          'Backup contains duplicate recurring bill transactions.',
        );
      }
      cycles.add(tx.recurringCycleKey);
    }
    if (tx.deletedAt === null) {
      const splitCheck = validateSplitGroup(tx, splitsByTxId.get(tx.id) ?? []);
      if (!splitCheck.ok) {
        throw new BackupError(
          'INVALID_PAYLOAD',
          splitCheck.error ?? 'Backup contains an invalid split transaction.',
        );
      }
    }
  }
}

/**
 * Builds a versioned portable backup envelope strictly containing synced entities
 * (Zod object parsing strips any non-synced or device-local keys automatically).
 * Shared verbatim by Phase 11 Layer 3 downloads and Phase 12 Google Drive snapshots.
 */
export async function buildBackupEnvelope(
  rawSnapshot: SyncedSnapshotV1,
  options: BuildBackupEnvelopeOptions,
): Promise<BackupEnvelope> {
  const sanitizedSnapshot = syncedSnapshotV1Schema.parse(rawSnapshot);
  const timezone = timeZoneSchema.parse(options.timezone);
  const exportedAt = normalizeUtcIso(options.exportedAt ?? new Date().toISOString());
  const canonical = canonicalizeJson(sanitizedSnapshot);
  const sha256Checksum = await computeSha256Hex(canonical);

  if (options.passphrase !== undefined) {
    const aad = buildEnvelopeAad({
      schemaVersion: BACKUP_ENVELOPE_SCHEMA_VERSION,
      exportedAt,
      timezone,
      sha256Checksum,
    });
    const encryptedPayload: EncryptedBackupPayload = await encryptBackupPayload(
      canonical,
      options.passphrase,
      {
        aad,
        ...(options.iterations !== undefined ? { iterations: options.iterations } : {}),
      },
    );
    return {
      format: BACKUP_FORMAT,
      schemaVersion: BACKUP_ENVELOPE_SCHEMA_VERSION,
      exportedAt,
      timezone,
      encrypted: true,
      sha256Checksum,
      payload: encryptedPayload,
    };
  }

  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_ENVELOPE_SCHEMA_VERSION,
    exportedAt,
    timezone,
    encrypted: false,
    sha256Checksum,
    payload: sanitizedSnapshot,
  };
}

/**
 * Validates raw backup JSON size (<= 25 MB), format header, schemaVersion, and
 * envelope shape BEFORE decryption or any Dexie write.
 */
export function parseBackupEnvelope(raw: unknown): BackupEnvelope {
  let candidate = raw;
  if (typeof raw === 'string') {
    if (raw.length > BACKUP_MAX_FILE_BYTES) {
      throw new BackupError(
        'FILE_TOO_LARGE',
        'Backup file exceeds the 25 MB safety limit and cannot be imported.',
      );
    }
    const byteLength = TEXT_ENCODER.encode(raw).byteLength;
    if (byteLength > BACKUP_MAX_FILE_BYTES) {
      throw new BackupError(
        'FILE_TOO_LARGE',
        'Backup file exceeds the 25 MB safety limit and cannot be imported.',
      );
    }
    try {
      candidate = JSON.parse(raw) as unknown;
    } catch {
      throw new BackupError(
        'INVALID_FORMAT',
        'Selected file is not valid JSON. Choose a FinPulse .json backup file.',
      );
    }
  }

  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    throw new BackupError('INVALID_FORMAT', 'This file is not a valid FinPulse backup envelope.');
  }

  const header = candidate as Record<string, unknown>;
  if (header['format'] !== BACKUP_FORMAT) {
    throw new BackupError(
      'INVALID_FORMAT',
      'Unrecognized backup format. Choose a file exported from FinPulse.',
    );
  }

  const version = header['schemaVersion'];
  if (typeof version === 'number' && version !== BACKUP_ENVELOPE_SCHEMA_VERSION) {
    throw new BackupError(
      'UNSUPPORTED_VERSION',
      `This backup uses format version ${String(version)}, while this app supports version ${String(BACKUP_ENVELOPE_SCHEMA_VERSION)}. Update FinPulse before importing.`,
    );
  }

  if (
    header['encrypted'] === true &&
    typeof header['payload'] === 'object' &&
    header['payload'] !== null
  ) {
    const kdf = header['payload'] as Record<string, unknown>;
    if (
      typeof kdf['iterations'] === 'number' &&
      (kdf['iterations'] < BACKUP_MIN_PBKDF2_ITERATIONS ||
        kdf['iterations'] > BACKUP_MAX_PBKDF2_ITERATIONS)
    ) {
      throw new BackupError(
        'UNSUPPORTED_KDF_PARAMS',
        'This encrypted backup uses unsupported encryption settings.',
      );
    }
  }

  const parsed = backupEnvelopeSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new BackupError(
      'INVALID_PAYLOAD',
      'Backup envelope is incomplete or corrupted. Verify the file and try again.',
    );
  }
  return parsed.data;
}

/**
 * Decrypts (if encrypted), parses strictly against `syncedSnapshotV1Schema`, verifies
 * canonical SHA-256 checksum in constant time, and validates intra-snapshot integrity.
 * Throws `BackupError` BEFORE any local database write can occur.
 */
export async function verifyAndDecodeBackup(
  envelope: BackupEnvelope,
  options?: VerifyAndDecodeOptions,
): Promise<DecodedBackup> {
  let snapshot: SyncedSnapshotV1;

  if (envelope.encrypted) {
    const passphrase = options?.passphrase ?? '';
    if (passphrase.length === 0) {
      throw new BackupError(
        'PASSPHRASE_REQUIRED',
        'This backup is encrypted. Enter your passphrase to unlock and verify it.',
      );
    }
    const aad = buildEnvelopeAad(envelope);
    const decryptedJson = await decryptBackupPayload(envelope.payload, passphrase, { aad });
    let decryptedObj: unknown;
    try {
      decryptedObj = JSON.parse(decryptedJson) as unknown;
    } catch {
      throw new BackupError(
        'INVALID_PAYLOAD',
        'Decrypted backup data is not valid JSON. The file may be corrupted.',
      );
    }
    const parsedSnapshot = syncedSnapshotV1Schema.safeParse(decryptedObj);
    if (!parsedSnapshot.success) {
      throw new BackupError(
        'INVALID_PAYLOAD',
        'Decrypted backup data failed schema validation. No local data was changed.',
      );
    }
    snapshot = parsedSnapshot.data;
  } else {
    const parsedSnapshot = syncedSnapshotV1Schema.safeParse(envelope.payload);
    if (!parsedSnapshot.success) {
      throw new BackupError(
        'INVALID_PAYLOAD',
        'Backup data failed schema validation. No local data was changed.',
      );
    }
    snapshot = parsedSnapshot.data;
  }

  const computedChecksum = await computeSha256Hex(canonicalizeJson(snapshot));
  if (!constantTimeEqualHex(computedChecksum, envelope.sha256Checksum)) {
    throw new BackupError(
      'CHECKSUM_MISMATCH',
      'Backup integrity check failed — this file appears modified or corrupted. No local data was changed.',
    );
  }

  validateSnapshotIntegrity(snapshot);

  return {
    envelope,
    snapshot,
    preview: buildBackupPreview(envelope, snapshot),
  };
}

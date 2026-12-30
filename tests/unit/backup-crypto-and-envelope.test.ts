import { describe, expect, it } from 'vitest';
import {
  BACKUP_ENVELOPE_SCHEMA_VERSION,
  BACKUP_FORMAT,
  BACKUP_MAX_FILE_BYTES,
  BACKUP_MAX_PBKDF2_ITERATIONS,
  BACKUP_MIN_PBKDF2_ITERATIONS,
  BACKUP_PBKDF2_ITERATIONS,
  BackupError,
  buildBackupEnvelope,
  canonicalizeJson,
  computeSha256Hex,
  constantTimeEqualBytes,
  constantTimeEqualHex,
  decryptBackupPayload,
  encryptBackupPayload,
  parseBackupEnvelope,
  verifyAndDecodeBackup,
} from '../../src/shared/backup';
import type { SyncedSnapshotV1 } from '../../src/shared/schema';
import {
  createDefaultPreferences,
  createStarterCategories,
  createStarterWallets,
} from '../../src/shared/seeds';

function makeSampleSnapshot(): SyncedSnapshotV1 {
  const nowIso = '2026-12-30T00:00:00.000Z';
  const deviceId = 'device-alpha';
  const prefs = createDefaultPreferences({ deviceId, nowIso });
  const categories = createStarterCategories({ deviceId, nowIso });
  const wallets = createStarterWallets({ deviceId, nowIso });
  const firstWallet = wallets[0];
  const foodSub = categories.find((c) => c.parentId !== null && c.name === 'Food');
  if (!firstWallet || !foodSub) {
    throw new Error('Starter seed fixture missing expected wallet or Food sub-category.');
  }

  return {
    schemaVersion: 1,
    appPreferences: [prefs],
    categories,
    wallets,
    contacts: [],
    tuitionStudents: [],
    savingsGoals: [],
    monthlyGoals: [],
    recurringRules: [],
    transactions: [
      {
        id: 'tx-bengali-1',
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
        deviceId,
        syncSeq: 5,
        kind: 'expense',
        date: '2026-12-30',
        occurredAt: nowIso,
        totalAmountPaisa: 7550,
        walletId: firstWallet.id,
        targetWalletId: null,
        linkedParentTransactionId: null,
        subCategoryId: foodSub.id,
        isSplit: false,
        necessity: 'essential',
        tags: ['lunch', 'ঢাকা'],
        note: 'দুপুরের খাবার — মানিব্যাগ',
        tuitionStudentId: null,
        recurringRuleId: null,
        recurringCycleKey: null,
        sourceDebtEntryId: null,
      },
    ],
    transactionSplits: [],
    quickTemplates: [],
    recurringOccurrences: [],
    debtEntries: [],
    categoryReallocations: [],
  };
}

describe('backup crypto & envelope (Seam 1)', () => {
  it('canonicalizes JSON deterministically regardless of key order and preserves Bengali UTF-8', async () => {
    const a = canonicalizeJson({ b: 2, a: { y: 'মানিব্যাগ', x: [3, 1, 2] } });
    const b = canonicalizeJson({ a: { x: [3, 1, 2], y: 'মানিব্যাগ' }, b: 2 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":{"x":[3,1,2],"y":"মানিব্যাগ"},"b":2}');
    expect(await computeSha256Hex(a)).toBe(await computeSha256Hex(b));
    expect(constantTimeEqualHex(await computeSha256Hex(a), await computeSha256Hex(b))).toBe(true);
    expect(constantTimeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(
      false,
    );
    expect(constantTimeEqualBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
  });

  it('round-trips unencrypted backup envelope with SHA-256 verification and preview summary', async () => {
    const snapshot = makeSampleSnapshot();
    // Inject non-synced local/secret-shaped keys to verify they are strictly stripped.
    const dirtyInput = {
      ...snapshot,
      pinHashHex: 'deadbeef',
      pinSaltHex: 'cafebabe',
      localState: [{ key: 'pinHashHex', value: 'secret' }],
      drive_credentials: [{ encrypted_refresh_token: 'secret' }],
    } as unknown as SyncedSnapshotV1;

    const envelope = await buildBackupEnvelope(dirtyInput, {
      timezone: 'Asia/Dhaka',
      exportedAt: '2026-12-30T01:00:00.000Z',
    });

    expect(envelope.format).toBe(BACKUP_FORMAT);
    expect(envelope.schemaVersion).toBe(BACKUP_ENVELOPE_SCHEMA_VERSION);
    expect(envelope.encrypted).toBe(false);
    expect(envelope.timezone).toBe('Asia/Dhaka');
    expect(envelope.sha256Checksum).toMatch(/^[0-9a-f]{64}$/);
    const rawJson = JSON.stringify(envelope);
    expect(rawJson).not.toContain('pinHashHex');
    expect(rawJson).not.toContain('pinSaltHex');
    expect(rawJson).not.toContain('localState');
    expect(rawJson).not.toContain('drive_credentials');

    const parsed = parseBackupEnvelope(rawJson);
    const decoded = await verifyAndDecodeBackup(parsed);
    expect(decoded.snapshot.transactions).toHaveLength(1);
    expect(decoded.snapshot.transactions[0]?.note).toBe('দুপুরের খাবার — মানিব্যাগ');
    expect(decoded.preview.encrypted).toBe(false);
    expect(decoded.preview.dateRange).toEqual({
      earliestDate: '2026-12-30',
      latestDate: '2026-12-30',
    });
    expect(decoded.preview.entityCounts.transactions).toEqual({ active: 1, deleted: 0 });
  });

  it('round-trips encrypted PBKDF2 + AES-GCM-256 backup envelope and preserves untrimmed passphrase', async () => {
    const snapshot = makeSampleSnapshot();
    const passphraseWithSpaces = '  My-সুরক্ষিত-Passphrase!  ';

    const envelope1 = await buildBackupEnvelope(snapshot, {
      timezone: 'Asia/Dhaka',
      exportedAt: '2026-12-30T02:00:00.000Z',
      passphrase: passphraseWithSpaces,
    });
    const envelope2 = await buildBackupEnvelope(snapshot, {
      timezone: 'Asia/Dhaka',
      exportedAt: '2026-12-30T02:00:00.000Z',
      passphrase: passphraseWithSpaces,
    });

    expect(envelope1.encrypted).toBe(true);
    if (!envelope1.encrypted || !envelope2.encrypted) {
      throw new Error('Expected encrypted envelopes.');
    }
    // Random salt and IV on every encryption.
    expect(envelope1.payload.saltBase64).not.toBe(envelope2.payload.saltBase64);
    expect(envelope1.payload.ivBase64).not.toBe(envelope2.payload.ivBase64);
    expect(envelope1.payload.iterations).toBe(BACKUP_PBKDF2_ITERATIONS);
    expect(JSON.stringify(envelope1.payload)).not.toContain('মানিব্যাগ');

    // Trimmed passphrase MUST fail because passphrases are never silently trimmed.
    await expect(
      verifyAndDecodeBackup(envelope1, { passphrase: passphraseWithSpaces.trim() }),
    ).rejects.toMatchObject({ code: 'WRONG_PASSPHRASE' });

    // Missing passphrase fails with PASSPHRASE_REQUIRED.
    await expect(verifyAndDecodeBackup(envelope1)).rejects.toMatchObject({
      code: 'PASSPHRASE_REQUIRED',
    });

    // Exact passphrase succeeds and verifies SHA-256 checksum.
    const decoded = await verifyAndDecodeBackup(envelope1, {
      passphrase: passphraseWithSpaces,
    });
    expect(decoded.snapshot.transactions[0]?.note).toBe('দুপুরের খাবার — মানিব্যাগ');
    expect(decoded.preview.encrypted).toBe(true);
  });

  it('rejects empty/whitespace passphrase on encrypt and enforces PBKDF2 iteration bounds on decrypt', async () => {
    const snapshot = makeSampleSnapshot();
    await expect(
      buildBackupEnvelope(snapshot, {
        timezone: 'Asia/Dhaka',
        passphrase: '   ',
      }),
    ).rejects.toMatchObject({ code: 'EMPTY_PASSPHRASE' });

    const encryptedLow = await encryptBackupPayload('{"a":1}', 'secret-pass', {
      iterations: BACKUP_MIN_PBKDF2_ITERATIONS,
    });
    expect(await decryptBackupPayload(encryptedLow, 'secret-pass')).toBe('{"a":1}');

    await expect(
      decryptBackupPayload(
        { ...encryptedLow, iterations: BACKUP_MIN_PBKDF2_ITERATIONS - 1 },
        'secret-pass',
      ),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_KDF_PARAMS' });

    await expect(
      decryptBackupPayload(
        { ...encryptedLow, iterations: BACKUP_MAX_PBKDF2_ITERATIONS + 1 },
        'secret-pass',
      ),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_KDF_PARAMS' });
  });

  it('rejects tampered payload, tampered checksum, tampered metadata AAD, oversized file, and unsupported version', async () => {
    const snapshot = makeSampleSnapshot();
    const unencrypted = await buildBackupEnvelope(snapshot, {
      timezone: 'Asia/Dhaka',
      exportedAt: '2026-12-30T03:00:00.000Z',
    });

    // Tamper payload amount
    const tamperedPayload = structuredClone(unencrypted);
    if (!tamperedPayload.encrypted && tamperedPayload.payload.transactions[0]) {
      tamperedPayload.payload.transactions[0].totalAmountPaisa = 99999;
    }
    await expect(verifyAndDecodeBackup(tamperedPayload)).rejects.toMatchObject({
      code: 'CHECKSUM_MISMATCH',
    });

    // Tamper checksum
    await expect(
      verifyAndDecodeBackup({
        ...unencrypted,
        sha256Checksum: '0'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: 'CHECKSUM_MISMATCH' });

    // Tamper metadata AAD on encrypted envelope
    const encrypted = await buildBackupEnvelope(snapshot, {
      timezone: 'Asia/Dhaka',
      exportedAt: '2026-12-30T03:00:00.000Z',
      passphrase: 'correct horse battery staple',
    });
    await expect(
      verifyAndDecodeBackup(
        { ...encrypted, timezone: 'UTC' },
        { passphrase: 'correct horse battery staple' },
      ),
    ).rejects.toMatchObject({ code: 'WRONG_PASSPHRASE' });

    // Unsupported schema version
    const futureEnvelope = { ...unencrypted, schemaVersion: 99 };
    expect(() => parseBackupEnvelope(futureEnvelope)).toThrow(BackupError);
    try {
      parseBackupEnvelope(futureEnvelope);
    } catch (err) {
      expect(err).toBeInstanceOf(BackupError);
      expect((err as BackupError).code).toBe('UNSUPPORTED_VERSION');
    }

    // Wrong format
    expect(() => parseBackupEnvelope({ ...unencrypted, format: 'other-app' })).toThrow(BackupError);

    // Oversized raw string (> 25 MB) rejected before JSON.parse
    const huge = 'x'.repeat(BACKUP_MAX_FILE_BYTES + 1);
    expect(() => parseBackupEnvelope(huge)).toThrow(BackupError);
    try {
      parseBackupEnvelope(huge);
    } catch (err) {
      expect((err as BackupError).code).toBe('FILE_TOO_LARGE');
    }
  });
});

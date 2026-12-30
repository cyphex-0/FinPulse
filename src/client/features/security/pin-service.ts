import { z } from 'zod';
import {
  BACKUP_PBKDF2_ITERATIONS,
  bytesToHex,
  constantTimeEqualHex,
  derivePbkdf2KeyBits,
  hexToBytes,
} from '../../../shared/backup/crypto';
import type { FinPulseDatabase } from '../../db';
import { LOCAL_STATE_KEYS, readLocalState, writeLocalState } from '../../storage/local-state';

export const PIN_SALT_BYTES = 16 as const;
export const PIN_PBKDF2_ITERATIONS = BACKUP_PBKDF2_ITERATIONS;
export const PIN_TIMEOUT_OPTIONS = [0, 1, 5, 15] as const;
export type PinTimeoutMinutes = (typeof PIN_TIMEOUT_OPTIONS)[number];
export const PIN_MAX_FAILED_ATTEMPTS = 5 as const;
export const PIN_COOLDOWN_MS = 30_000 as const;

const PIN_DIGITS_RE = /^\d{4,6}$/;

export interface StoredPinHash {
  saltHex: string;
  hashHex: string;
  iterations: number;
}

export interface LocalPinConfig {
  enabled: boolean;
  timeoutMinutes: PinTimeoutMinutes;
  saltHex: string | null;
  hashHex: string | null;
  iterations: number;
  failedAttempts: number;
  cooldownUntilMs: number | null;
  lastBackgroundedAtMs: number | null;
}

export function formatPinTimeoutLabel(minutes: PinTimeoutMinutes): string {
  switch (minutes) {
    case 0:
      return 'Immediate';
    case 1:
      return '1 min';
    case 5:
      return '5 min';
    case 15:
      return '15 min';
  }
}

export function validatePinFormat(pin: string): { ok: true } | { ok: false; error: string } {
  if (!PIN_DIGITS_RE.test(pin)) {
    return { ok: false, error: 'PIN must be 4 to 6 digits (0–9).' };
  }
  return { ok: true };
}

function normalizeTimeoutMinutes(value: number | null): PinTimeoutMinutes {
  if (value === 0 || value === 1 || value === 5 || value === 15) {
    return value;
  }
  return 1;
}

/**
 * Hashes a 4–6 digit PIN using a fresh 16-byte CSPRNG salt (`crypto.getRandomValues`)
 * and PBKDF2-HMAC-SHA256 (210,000 iterations). Never logs the PIN, salt, or hash.
 */
export async function hashPin(
  pin: string,
  options?: { iterations?: number },
): Promise<StoredPinHash> {
  const valid = validatePinFormat(pin);
  if (!valid.ok) {
    throw new Error(valid.error);
  }
  const salt = new Uint8Array(PIN_SALT_BYTES);
  crypto.getRandomValues(salt);
  const iterations = options?.iterations ?? PIN_PBKDF2_ITERATIONS;
  const derivedBits = await derivePbkdf2KeyBits(pin, salt, iterations, 256);
  return {
    saltHex: bytesToHex(salt),
    hashHex: bytesToHex(derivedBits),
    iterations,
  };
}

/**
 * Constant-time PIN verification against the stored device-local salted PBKDF2 hash.
 */
export async function verifyPinAgainstHash(pin: string, stored: StoredPinHash): Promise<boolean> {
  if (!validatePinFormat(pin).ok) {
    return false;
  }
  const salt = hexToBytes(stored.saltHex);
  if (salt === null || salt.byteLength < 8) {
    return false;
  }
  try {
    const derivedBits = await derivePbkdf2KeyBits(pin, salt, stored.iterations, 256);
    return constantTimeEqualHex(bytesToHex(derivedBits), stored.hashHex);
  } catch {
    return false;
  }
}

export async function readPinConfig(db: FinPulseDatabase): Promise<LocalPinConfig> {
  const [enabled, timeout, saltHex, hashHex, iterations, attempts, cooldownUntil, bgAt] =
    await Promise.all([
      readLocalState(LOCAL_STATE_KEYS.pinEnabled, z.boolean(), db),
      readLocalState(LOCAL_STATE_KEYS.pinTimeoutMinutes, z.number().int().nonnegative(), db),
      readLocalState(LOCAL_STATE_KEYS.pinSaltHex, z.string().nullable(), db),
      readLocalState(LOCAL_STATE_KEYS.pinHashHex, z.string().nullable(), db),
      readLocalState(LOCAL_STATE_KEYS.pinIterations, z.number().int().positive(), db),
      readLocalState(LOCAL_STATE_KEYS.pinFailedAttempts, z.number().int().nonnegative(), db),
      readLocalState(LOCAL_STATE_KEYS.pinCooldownUntil, z.number().nullable(), db),
      readLocalState(LOCAL_STATE_KEYS.pinLastBackgroundedAt, z.number().nullable(), db),
    ]);

  const hasValidHash =
    typeof saltHex === 'string' &&
    saltHex.length > 0 &&
    typeof hashHex === 'string' &&
    hashHex.length > 0;

  return {
    enabled: enabled === true && hasValidHash,
    timeoutMinutes: normalizeTimeoutMinutes(timeout),
    saltHex: hasValidHash ? saltHex : null,
    hashHex: hasValidHash ? hashHex : null,
    iterations: iterations ?? PIN_PBKDF2_ITERATIONS,
    failedAttempts: attempts ?? 0,
    cooldownUntilMs: cooldownUntil,
    lastBackgroundedAtMs: bgAt,
  };
}

export async function enableOrChangePin(
  db: FinPulseDatabase,
  pin: string,
  timeoutMinutes?: PinTimeoutMinutes,
): Promise<LocalPinConfig> {
  const hashed = await hashPin(pin);
  const currentTimeout =
    timeoutMinutes ??
    normalizeTimeoutMinutes(
      await readLocalState(LOCAL_STATE_KEYS.pinTimeoutMinutes, z.number().int().nonnegative(), db),
    );
  const nowIso = new Date().toISOString();

  await db.transaction('rw', db.localState, async () => {
    await db.localState.bulkPut([
      { key: LOCAL_STATE_KEYS.pinEnabled, value: true, updatedAt: nowIso },
      { key: LOCAL_STATE_KEYS.pinTimeoutMinutes, value: currentTimeout, updatedAt: nowIso },
      { key: LOCAL_STATE_KEYS.pinSaltHex, value: hashed.saltHex, updatedAt: nowIso },
      { key: LOCAL_STATE_KEYS.pinHashHex, value: hashed.hashHex, updatedAt: nowIso },
      { key: LOCAL_STATE_KEYS.pinIterations, value: hashed.iterations, updatedAt: nowIso },
      { key: LOCAL_STATE_KEYS.pinFailedAttempts, value: 0, updatedAt: nowIso },
      { key: LOCAL_STATE_KEYS.pinCooldownUntil, value: null, updatedAt: nowIso },
      { key: LOCAL_STATE_KEYS.pinLastBackgroundedAt, value: null, updatedAt: nowIso },
    ]);
  });

  return readPinConfig(db);
}

export async function updatePinTimeout(
  db: FinPulseDatabase,
  timeoutMinutes: PinTimeoutMinutes,
): Promise<void> {
  await writeLocalState(LOCAL_STATE_KEYS.pinTimeoutMinutes, timeoutMinutes, db);
}

/**
 * Clears all device-local PIN secrets strictly from `localState`.
 * NEVER modifies any synced table or `dirty:*` outbox entry.
 */
export async function disablePin(db: FinPulseDatabase): Promise<void> {
  const nowIso = new Date().toISOString();
  await db.transaction('rw', db.localState, async () => {
    await db.localState.bulkPut([
      { key: LOCAL_STATE_KEYS.pinEnabled, value: false, updatedAt: nowIso },
      { key: LOCAL_STATE_KEYS.pinSaltHex, value: null, updatedAt: nowIso },
      { key: LOCAL_STATE_KEYS.pinHashHex, value: null, updatedAt: nowIso },
      { key: LOCAL_STATE_KEYS.pinIterations, value: PIN_PBKDF2_ITERATIONS, updatedAt: nowIso },
      { key: LOCAL_STATE_KEYS.pinFailedAttempts, value: 0, updatedAt: nowIso },
      { key: LOCAL_STATE_KEYS.pinCooldownUntil, value: null, updatedAt: nowIso },
      { key: LOCAL_STATE_KEYS.pinLastBackgroundedAt, value: null, updatedAt: nowIso },
    ]);
  });
}

export async function recordPinFailedAttempt(
  db: FinPulseDatabase,
  nowMs: number = Date.now(),
): Promise<{ failedAttempts: number; cooldownUntilMs: number | null }> {
  const prev =
    (await readLocalState(
      LOCAL_STATE_KEYS.pinFailedAttempts,
      z.number().int().nonnegative(),
      db,
    )) ?? 0;
  const failedAttempts = prev + 1;
  const cooldownUntilMs =
    failedAttempts >= PIN_MAX_FAILED_ATTEMPTS ? nowMs + PIN_COOLDOWN_MS : null;
  await Promise.all([
    writeLocalState(LOCAL_STATE_KEYS.pinFailedAttempts, failedAttempts, db),
    writeLocalState(LOCAL_STATE_KEYS.pinCooldownUntil, cooldownUntilMs, db),
  ]);
  return { failedAttempts, cooldownUntilMs };
}

export async function resetPinFailedAttempts(db: FinPulseDatabase): Promise<void> {
  await Promise.all([
    writeLocalState(LOCAL_STATE_KEYS.pinFailedAttempts, 0, db),
    writeLocalState(LOCAL_STATE_KEYS.pinCooldownUntil, null, db),
  ]);
}

export async function recordBackgroundTimestamp(
  db: FinPulseDatabase,
  nowMs: number = Date.now(),
): Promise<void> {
  await writeLocalState(LOCAL_STATE_KEYS.pinLastBackgroundedAt, nowMs, db);
}

export function shouldAutoLockOnResume(
  config: Pick<LocalPinConfig, 'enabled' | 'timeoutMinutes'>,
  backgroundedAtMs: number | null,
  nowMs: number,
): boolean {
  if (!config.enabled) {
    return false;
  }
  if (config.timeoutMinutes === 0) {
    return true;
  }
  if (backgroundedAtMs === null) {
    return false;
  }
  return nowMs - backgroundedAtMs >= config.timeoutMinutes * 60_000;
}

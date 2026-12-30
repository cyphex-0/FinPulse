import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultPreferences,
  createStarterCategories,
  createStarterWallets,
} from '../../src/shared/seeds';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db';
import { createSyncOutbox, makeDirtyKey } from '../../src/client/sync/outbox';
import {
  disablePin,
  enableOrChangePin,
  hashPin,
  PIN_COOLDOWN_MS,
  PIN_MAX_FAILED_ATTEMPTS,
  PIN_PBKDF2_ITERATIONS,
  readPinConfig,
  recordPinFailedAttempt,
  resetPinFailedAttempts,
  shouldAutoLockOnResume,
  updatePinTimeout,
  validatePinFormat,
  verifyPinAgainstHash,
} from '../../src/client/features/security/pin-service';
import { recoverPinWithGoogleReauth } from '../../src/client/features/security/pin-recovery';

const openDbs: FinPulseDatabase[] = [];

function makeDb(name: string): FinPulseDatabase {
  const db = createFinPulseDb(`finpulse-pin-test-${name}-${crypto.randomUUID()}`);
  openDbs.push(db);
  return db;
}

afterEach(async () => {
  while (openDbs.length > 0) {
    const db = openDbs.pop();
    if (db) {
      db.close();
      await db.delete();
    }
  }
});

describe('Local PIN lock & online Google recovery (Seam 4)', () => {
  it('validates strictly 4-6 ASCII digits', () => {
    expect(validatePinFormat('123').ok).toBe(false);
    expect(validatePinFormat('1234567').ok).toBe(false);
    expect(validatePinFormat('12a4').ok).toBe(false);
    expect(validatePinFormat(' 1234 ').ok).toBe(false);
    expect(validatePinFormat('0420')).toEqual({ ok: true });
    expect(validatePinFormat('987654')).toEqual({ ok: true });
  });

  it('hashes with unique random salts via PBKDF2-SHA256 and verifies accurately', async () => {
    const h1 = await hashPin('4829');
    const h2 = await hashPin('4829');
    expect(h1.iterations).toBe(PIN_PBKDF2_ITERATIONS);
    expect(h1.saltHex).toMatch(/^[0-9a-f]{32}$/); // 16 random bytes
    expect(h1.hashHex).toMatch(/^[0-9a-f]{64}$/); // 256-bit digest
    expect(h1.saltHex).not.toBe(h2.saltHex);
    expect(h1.hashHex).not.toBe(h2.hashHex);

    expect(await verifyPinAgainstHash('4829', h1)).toBe(true);
    expect(await verifyPinAgainstHash('4820', h1)).toBe(false);
    expect(await verifyPinAgainstHash('48290', h1)).toBe(false);
  });

  it('evaluates auto-lock timeout options (Immediate, 1, 5, 15 min) and 5-attempt cooldown', async () => {
    const db = makeDb('timeout-cooldown');
    await enableOrChangePin(db, '2580', 0);
    let config = await readPinConfig(db);
    expect(config.enabled).toBe(true);
    expect(config.timeoutMinutes).toBe(0);
    expect(shouldAutoLockOnResume(config, 1_000, 1_001)).toBe(true); // Immediate

    await updatePinTimeout(db, 5);
    config = await readPinConfig(db);
    expect(config.timeoutMinutes).toBe(5);
    expect(shouldAutoLockOnResume(config, 1_000, 1_000 + 4 * 60_000)).toBe(false);
    expect(shouldAutoLockOnResume(config, 1_000, 1_000 + 5 * 60_000)).toBe(true);

    // 5 consecutive failed attempts trigger 30s cooldown
    const nowMs = 1_700_000_000_000;
    let state = { failedAttempts: 0, cooldownUntilMs: null as number | null };
    for (let i = 0; i < PIN_MAX_FAILED_ATTEMPTS; i += 1) {
      state = await recordPinFailedAttempt(db, nowMs);
    }
    expect(state.failedAttempts).toBe(PIN_MAX_FAILED_ATTEMPTS);
    expect(state.cooldownUntilMs).toBe(nowMs + PIN_COOLDOWN_MS);

    await resetPinFailedAttempts(db);
    config = await readPinConfig(db);
    expect(config.failedAttempts).toBe(0);
    expect(config.cooldownUntilMs).toBeNull();

    await disablePin(db);
    config = await readPinConfig(db);
    expect(config.enabled).toBe(false);
    expect(config.saltHex).toBeNull();
    expect(config.hashHex).toBeNull();
  });

  it('recovers forgotten PIN strictly on online verified Google re-auth while preserving all unsynced local data', async () => {
    const db = makeDb('recovery');
    const nowIso = '2026-12-30T04:00:00.000Z';
    const outbox = createSyncOutbox(db, {
      getDeviceId: () => Promise.resolve('device-pin'),
      now: () => new Date(nowIso),
    });

    const prefs = createDefaultPreferences({ deviceId: 'device-pin', nowIso });
    const cats = createStarterCategories({ deviceId: 'device-pin', nowIso });
    const wallets = createStarterWallets({
      deviceId: 'device-pin',
      nowIso,
    });
    const cash = wallets[0];
    const food = cats.find((c) => c.parentId !== null && c.name === 'Food');
    if (!cash || !food) {
      throw new Error('Missing starter fixture.');
    }

    await outbox.putSyncedRecordsBatch([
      { table: 'appPreferences', record: prefs },
      ...cats.map((record) => ({ table: 'categories' as const, record })),
      ...wallets.map((record) => ({ table: 'wallets' as const, record })),
      {
        table: 'transactions',
        record: {
          id: 'tx-unsynced-important',
          kind: 'expense',
          date: '2026-12-30',
          occurredAt: nowIso,
          totalAmountPaisa: 9500,
          walletId: cash.id,
          targetWalletId: null,
          linkedParentTransactionId: null,
          subCategoryId: food.id,
          isSplit: false,
          necessity: 'essential',
          tags: ['offline'],
          note: 'Unsynced offline entry MUST survive PIN recovery',
          tuitionStudentId: null,
          recurringRuleId: null,
          recurringCycleKey: null,
          sourceDebtEntryId: null,
        },
      },
    ]);

    await enableOrChangePin(db, '1357', 1);

    // 1. Offline recovery refuses and keeps PIN locked
    const offlineVerify = vi.fn();
    const offlineRes = await recoverPinWithGoogleReauth({
      db,
      isOnline: false,
      idToken: 'fake-token',
      verifyCredential: offlineVerify,
    });
    expect(offlineRes.ok).toBe(false);
    expect(offlineVerify).not.toHaveBeenCalled();
    expect((await readPinConfig(db)).enabled).toBe(true);

    // 2. Online unauthorized / failed verification keeps PIN locked
    const deniedRes = await recoverPinWithGoogleReauth({
      db,
      isOnline: true,
      idToken: 'bad-token',
      verifyCredential: vi.fn().mockResolvedValue({
        ok: false,
        error: 'Access denied.',
      }),
    });
    expect(deniedRes.ok).toBe(false);
    expect((await readPinConfig(db)).enabled).toBe(true);

    // 3. Online verified Google re-auth clears local PIN ONLY — unsynced row & dirty flag survive!
    const okRes = await recoverPinWithGoogleReauth({
      db,
      isOnline: true,
      idToken: 'valid-google-id-token',
      verifyCredential: vi.fn().mockResolvedValue({ ok: true }),
    });
    expect(okRes.ok).toBe(true);
    const after = await readPinConfig(db);
    expect(after.enabled).toBe(false);
    expect(after.hashHex).toBeNull();
    expect(after.saltHex).toBeNull();

    // Unsynced local data & dirty outbox entry are 100% preserved!
    expect((await db.transactions.get('tx-unsynced-important'))?.totalAmountPaisa).toBe(9500);
    expect(
      await db.localState.get(makeDirtyKey('transactions', 'tx-unsynced-important')),
    ).toBeDefined();
  });
});

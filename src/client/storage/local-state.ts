import { z } from 'zod';
import { createFinPulseDb, type FinPulseDatabase } from '../db';

export const LOCAL_STATE_KEYS = {
  deviceId: 'deviceId',
  cachedProfile: 'cachedProfile',
  privacyMaskEnabled: 'privacyMaskEnabled',
  themePreference: 'themePreference',
} as const;

/**
 * Strictly non-sensitive UI boot mirrors (never auth tokens, emails, or financial data).
 */
export const UI_MIRROR_KEYS = {
  theme: 'finpulse:theme',
  privacyMask: 'finpulse:privacy-mask',
  sidebarCollapsed: 'finpulse:sidebar-collapsed',
} as const;

let singletonDb: FinPulseDatabase | null = null;

export function getAppDb(): FinPulseDatabase {
  if (singletonDb === null) {
    singletonDb = createFinPulseDb();
  }
  return singletonDb;
}

export async function readLocalState<T>(
  key: string,
  schema: z.ZodType<T>,
  db: FinPulseDatabase = getAppDb(),
): Promise<T | null> {
  try {
    const entry = await db.localState.get(key);
    if (!entry) {
      return null;
    }
    const parsed = schema.safeParse(entry.value);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function writeLocalState(
  key: string,
  value: unknown,
  db: FinPulseDatabase = getAppDb(),
): Promise<void> {
  await db.localState.put({
    key,
    value,
    updatedAt: new Date().toISOString(),
  });
}

export async function deleteLocalState(
  key: string,
  db: FinPulseDatabase = getAppDb(),
): Promise<void> {
  await db.localState.delete(key);
}

export async function getOrCreateDeviceId(db: FinPulseDatabase = getAppDb()): Promise<string> {
  const existing = await readLocalState(LOCAL_STATE_KEYS.deviceId, z.string().min(1), db);
  if (existing !== null) {
    return existing;
  }
  const generated = crypto.randomUUID();
  await writeLocalState(LOCAL_STATE_KEYS.deviceId, generated, db);
  return generated;
}

export function safeReadStorageMirror(key: string): string | null {
  try {
    if (typeof globalThis.localStorage === 'undefined') {
      return null;
    }
    return globalThis.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeWriteStorageMirror(key: string, value: string): void {
  try {
    if (typeof globalThis.localStorage === 'undefined') {
      return;
    }
    globalThis.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

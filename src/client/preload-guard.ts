export const PRELOAD_GUARD_KEY = 'finpulse:preload-reload-at';
export const PRELOAD_GUARD_COOLDOWN_MS = 60_000;

export interface PreloadErrorEventLike {
  preventDefault(): void;
}

export interface PreloadGuardTarget {
  addEventListener(
    type: 'vite:preloadError',
    listener: (event: PreloadErrorEventLike) => void,
  ): void;
}

export interface PreloadGuardStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PreloadGuardDeps {
  target: PreloadGuardTarget;
  storage: PreloadGuardStorage;
  isOnline: () => boolean;
  reload: () => void;
  now?: () => number;
  cooldownMs?: number;
}

/**
 * Guards dynamic-import preload failures across stale deployments:
 * - Never reloads while offline (avoids trapping offline PWAs in a browser error page).
 * - Reloads at most once within the cooldown window (avoids infinite reload loops).
 */
export function installPreloadErrorGuard(deps: PreloadGuardDeps): void {
  const now = deps.now ?? (() => Date.now());
  const cooldownMs = deps.cooldownMs ?? PRELOAD_GUARD_COOLDOWN_MS;

  // Clear expired marker on a healthy boot so future deployments can recover once.
  const existingRaw = safeGet(deps.storage, PRELOAD_GUARD_KEY);
  if (existingRaw !== null) {
    const existingTs = Number(existingRaw);
    if (!Number.isFinite(existingTs) || now() - existingTs >= cooldownMs) {
      safeRemove(deps.storage, PRELOAD_GUARD_KEY);
    }
  }

  deps.target.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();

    if (!deps.isOnline()) {
      return;
    }

    const currentTime = now();
    const lastReloadRaw = safeGet(deps.storage, PRELOAD_GUARD_KEY);
    if (lastReloadRaw !== null) {
      const lastReloadAt = Number(lastReloadRaw);
      if (Number.isFinite(lastReloadAt) && currentTime - lastReloadAt < cooldownMs) {
        return;
      }
    }

    safeSet(deps.storage, PRELOAD_GUARD_KEY, String(currentTime));
    deps.reload();
  });
}

function safeGet(storage: PreloadGuardStorage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(storage: PreloadGuardStorage, key: string, value: string): void {
  try {
    storage.setItem(key, value);
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

function safeRemove(storage: PreloadGuardStorage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

import { describe, expect, it, vi } from 'vitest';
import {
  installPreloadErrorGuard,
  PRELOAD_GUARD_COOLDOWN_MS,
  PRELOAD_GUARD_KEY,
  type PreloadErrorEventLike,
  type PreloadGuardStorage,
} from '../../src/client/preload-guard.ts';

function createMemoryStorage(): PreloadGuardStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

function createFakeTarget() {
  let listener: ((event: PreloadErrorEventLike) => void) | null = null;
  return {
    target: {
      addEventListener: (
        _type: 'vite:preloadError',
        cb: (event: PreloadErrorEventLike) => void,
      ) => {
        listener = cb;
      },
    },
    dispatch: (): { prevented: boolean } => {
      let prevented = false;
      listener?.({
        preventDefault: () => {
          prevented = true;
        },
      });
      return { prevented };
    },
  };
}

describe('installPreloadErrorGuard', () => {
  it('reloads once when online and suppresses loop within cooldown window', () => {
    const storage = createMemoryStorage();
    const { target, dispatch } = createFakeTarget();
    const isOnline = vi.fn(() => true);
    const reload = vi.fn();
    let currentTime = 1_000_000;

    installPreloadErrorGuard({
      target,
      storage,
      isOnline,
      reload,
      now: () => currentTime,
    });

    const first = dispatch();
    expect(first.prevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem(PRELOAD_GUARD_KEY)).toBe(String(currentTime));

    // Repeat failure inside cooldown window must not reload again.
    currentTime += 5_000;
    const second = dispatch();
    expect(second.prevented).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    // After cooldown expires, a future deploy may reload once again.
    currentTime += PRELOAD_GUARD_COOLDOWN_MS;
    dispatch();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('never reloads while offline', () => {
    const storage = createMemoryStorage();
    const { target, dispatch } = createFakeTarget();
    const isOnline = vi.fn(() => false);
    const reload = vi.fn();

    installPreloadErrorGuard({
      target,
      storage,
      isOnline,
      reload,
      now: () => 2_000_000,
    });

    const result = dispatch();
    expect(result.prevented).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    expect(storage.getItem(PRELOAD_GUARD_KEY)).toBeNull();
  });

  it('clears expired guard marker on healthy boot', () => {
    const storage = createMemoryStorage();
    storage.setItem(PRELOAD_GUARD_KEY, '1000');
    const isOnline = vi.fn(() => true);
    const reload = vi.fn();
    const { target } = createFakeTarget();

    installPreloadErrorGuard({
      target,
      storage,
      isOnline,
      reload,
      now: () => 1000 + PRELOAD_GUARD_COOLDOWN_MS,
    });

    expect(storage.getItem(PRELOAD_GUARD_KEY)).toBeNull();
  });
});

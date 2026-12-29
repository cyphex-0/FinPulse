import { describe, expect, it, vi } from 'vitest';
import { createSwUpdateStore } from '../../src/client/pwa/sw-update-store.ts';
import { resolveRouteId } from '../../src/client/routes/route-config.ts';
import { parseThemePreference, resolveTheme } from '../../src/client/theme/theme-store.ts';

describe('Theme helpers, SW update store & route resolution', () => {
  it('resolves Light, Dark, and System theme preferences cleanly', () => {
    expect(parseThemePreference('dark')).toBe('dark');
    expect(parseThemePreference('light')).toBe('light');
    expect(parseThemePreference('system')).toBe('system');
    expect(parseThemePreference('unknown')).toBe('system');

    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('handles SW update toast lifecycle without disrupting active sessions', async () => {
    const store = createSwUpdateStore();
    const subscriber = vi.fn();
    store.subscribe(subscriber);

    expect(store.getState()).toEqual({
      needRefresh: false,
      offlineReady: false,
      isUpdating: false,
    });

    store.markOfflineReady();
    expect(store.getState().offlineReady).toBe(true);

    store.markNeedRefresh();
    expect(store.getState().needRefresh).toBe(true);

    store.dismissRefresh();
    expect(store.getState().needRefresh).toBe(false);

    const failingUpdate = vi.fn(() => Promise.reject(new Error('network fail')));
    store.setUpdateHandler(failingUpdate);
    store.markNeedRefresh();
    await store.applyUpdate();
    expect(failingUpdate).toHaveBeenCalledWith(true);
    expect(store.getState().isUpdating).toBe(false);
    expect(store.getState().needRefresh).toBe(true);

    const okUpdate = vi.fn(() => Promise.resolve());
    store.setUpdateHandler(okUpdate);
    await store.applyUpdate();
    expect(okUpdate).toHaveBeenCalledWith(true);
    expect(subscriber).toHaveBeenCalled();
  });

  it('resolves all 5 tab routes including trailing slashes and fallback', () => {
    expect(resolveRouteId('/')).toBe('home');
    expect(resolveRouteId('/history')).toBe('history');
    expect(resolveRouteId('/history/')).toBe('history');
    expect(resolveRouteId('/analytics')).toBe('analytics');
    expect(resolveRouteId('/wallets')).toBe('wallets');
    expect(resolveRouteId('/settings')).toBe('settings');
    expect(resolveRouteId('/unknown-path')).toBe('home');
  });
});

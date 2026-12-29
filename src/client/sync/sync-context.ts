import { createContext, use } from 'react';
import type { SyncBadgeSnapshot, SyncBootstrapState } from '../../shared/sync';

export interface SyncContextValue {
  snapshot: SyncBadgeSnapshot;
  actions: {
    syncNow: () => Promise<void>;
    refreshState: () => Promise<SyncBadgeSnapshot>;
  };
}

export const SyncContext = createContext<SyncContextValue | null>(null);

export function useSync(): SyncContextValue {
  const ctx = use(SyncContext);
  if (ctx === null) {
    throw new Error('useSync must be used within SyncProvider.');
  }
  return ctx;
}

/**
 * Bootstrap completion hook (Journey 6 safety guard).
 * Phase 5 Onboarding MUST wait for `completed === true` (or offline with explicit user choice)
 * before triggering starter-wallet setup so cloud restore is never overwritten or duplicated.
 */
export function useSyncBootstrap(): SyncBootstrapState {
  return useSync().snapshot.bootstrap;
}

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SyncBadgeSnapshot } from '../../shared/sync';
import { useAuth } from '../auth/auth-context';
import { getAppDb } from '../storage/local-state';
import { createSyncApiClient } from './api-client';
import { createSyncCoordinator, type SyncCoordinator } from './coordinator';
import { getDefaultSyncOutbox } from './outbox';
import { SyncContext, type SyncContextValue } from './sync-context';

export function SyncProvider({ children }: { children: ReactNode }) {
  const {
    state: { status: authStatus, isOnline },
    actions: { markSessionExpired },
    meta: { canAccessLocalApp },
  } = useAuth();

  const markSessionExpiredRef = useRef(markSessionExpired);
  const authStatusRef = useRef(authStatus);
  const canAccessRef = useRef(canAccessLocalApp);

  useEffect(() => {
    markSessionExpiredRef.current = markSessionExpired;
    authStatusRef.current = authStatus;
    canAccessRef.current = canAccessLocalApp;
  }, [markSessionExpired, authStatus, canAccessLocalApp]);

  const coordinatorRef = useRef<SyncCoordinator | null>(null);
  const [snapshot, setSnapshot] = useState<SyncBadgeSnapshot>(() => ({
    status: isOnline ? 'synced' : 'offline',
    pendingCount: 0,
    detailText: isOnline ? 'Ready to sync.' : 'Offline — local reads and writes remain available.',
    isOnline,
    isSyncing: false,
    isDebouncing: false,
    authPaused: false,
    lastSyncedAt: null,
    lastSyncedSeq: 0,
    errorKind: null,
    errorMessage: null,
    rejectedCount: 0,
    bootstrap: {
      completed: false,
      isBootstrapping: false,
      fetchedCount: 0,
      currentTable: null,
    },
  }));
  const snapshotRef = useRef(snapshot);
  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  useEffect(() => {
    const outbox = getDefaultSyncOutbox();
    const coordinator = createSyncCoordinator({
      db: getAppDb(),
      outbox,
      api: createSyncApiClient(),
      isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine),
      onAuthExpired: () => {
        markSessionExpiredRef.current();
      },
    });
    coordinatorRef.current = coordinator;

    const unsubscribeSnapshot = coordinator.subscribe(setSnapshot);
    const unsubscribeMutations = outbox.subscribeToOutboxMutations(() => {
      coordinator.notifyLocalMutation();
    });

    void coordinator.refreshState().catch(() => {
      // Non-fatal: UI keeps initial state until next trigger.
    });

    const canSyncNow = () =>
      canAccessRef.current &&
      authStatusRef.current !== 'signed_out' &&
      authStatusRef.current !== 'bootstrapping';

    const onOnline = () => {
      if (canSyncNow()) {
        coordinator.handleConnectivityChange(true);
      } else {
        void coordinator.refreshState().catch(() => {});
      }
    };
    const onOffline = () => {
      coordinator.handleConnectivityChange(false);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && canSyncNow()) {
        void coordinator.triggerSync('visibility');
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      unsubscribeMutations();
      unsubscribeSnapshot();
      coordinator.dispose();
      coordinatorRef.current = null;
    };
  }, []);

  const prevAuthStatusRef = useRef(authStatus);
  useEffect(() => {
    const coordinator = coordinatorRef.current;
    const prevAuthStatus = prevAuthStatusRef.current;
    prevAuthStatusRef.current = authStatus;

    if (coordinator === null || !canAccessLocalApp) {
      return;
    }

    // Wait for AuthProvider session check to settle at `authenticated` before launching
    // cloud sync, avoiding needless 401/offline races while /api/auth/session is in flight.
    if (authStatus === 'authenticated') {
      if (prevAuthStatus === 'session_expired' || coordinator.getSnapshot().authPaused) {
        void coordinator.resumeAfterAuth();
      } else {
        void coordinator.triggerSync('launch');
      }
    }
  }, [authStatus, canAccessLocalApp]);

  const syncNow = useCallback(async () => {
    const coordinator = coordinatorRef.current;
    if (coordinator === null) {
      return;
    }
    await coordinator.triggerSync('manual');
  }, []);

  const refreshState = useCallback(async () => {
    const coordinator = coordinatorRef.current;
    if (coordinator === null) {
      return snapshotRef.current;
    }
    return coordinator.refreshState();
  }, []);

  const value = useMemo<SyncContextValue>(
    () => ({
      snapshot,
      actions: { syncNow, refreshState },
    }),
    [snapshot, syncNow, refreshState],
  );

  return <SyncContext value={value}>{children}</SyncContext>;
}

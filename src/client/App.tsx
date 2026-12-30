import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './auth/auth-context';
import { AuthProvider } from './auth/AuthProvider';
import { BrandMark } from './components/Icons';
import { SignInView } from './components/SignInView';
import { SwUpdateToast } from './components/SwUpdateToast';
import { SyncStatusControl } from './components/SyncStatusControl';
import {
  readLastLocalBackupAt,
  subscribeToLocalBackupTimestamp,
} from './features/backup/backup-service';
import { partitionContactsByStatus } from './features/debts/debt-service';
import { createDriveApiClient } from './features/drive/drive-api-client';
import {
  computeLatestBackupTimestamp,
  subscribeToDriveBackupTimestamp,
} from './features/drive/drive-backup-service';
import { IncomeDrawerProvider } from './features/income/IncomeDrawerProvider';
import { OnboardingGate } from './features/onboarding/OnboardingGate';
import { RecurringProvider } from './features/recurring/RecurringProvider';
import { useReminderEngine } from './features/reminders/reminder-context';
import { ReminderEngineProvider } from './features/reminders/ReminderEngineProvider';
import { ReviewRitualProvider } from './features/review/ReviewRitualProvider';
import { usePinLock } from './features/security/pin-context';
import { PinLockOverlay } from './features/security/PinLockOverlay';
import { PinLockProvider } from './features/security/PinLockProvider';
import { QuickAddProvider } from './features/transactions/QuickAddProvider';
import {
  TransactionLinksContext,
  type TransactionLinkCallbacks,
} from './features/transactions/transaction-hooks';
import { UndoToastProvider } from './features/transactions/UndoToastProvider';
import { TransferDrawerProvider } from './features/transfers/TransferDrawerProvider';
import { runAutoPurgeSweep } from './features/trash/trash-service';
import type { WalletsSubTab } from './features/wallets/WalletsView';
import { useContacts, useDebtEntries } from './hooks/useFinPulseData';
import { MonthProvider } from './month/MonthProvider';
import { PreferencesProvider } from './preferences/PreferencesProvider';
import { useDocumentTitle } from './privacy/privacy-context';
import { PrivacyMaskProvider } from './privacy/PrivacyMaskProvider';
import { getRouteDefinition, resolveRouteId, type AppRouteId } from './routes/route-config';
import { RouteContent, type SettingsSection } from './routes/StubViews';
import { KeyboardShortcutsProvider } from './shortcuts/KeyboardShortcutsProvider';
import { AppShell } from './shell/AppShell';
import { getAppDb } from './storage/local-state';
import { createSyncApiClient } from './sync/api-client';
import { getDefaultSyncOutbox } from './sync/outbox';
import { SyncProvider } from './sync/SyncProvider';
import { ThemeProvider } from './theme/ThemeProvider';

function Phase11MaintenanceBridge({ onOpenBackups }: { onOpenBackups: () => void }) {
  const {
    state: { status: authStatus, isOnline },
  } = useAuth();
  const {
    actions: { setBackupReminderSource },
  } = useReminderEngine();
  const onOpenBackupsRef = useRef(onOpenBackups);
  const lastLocalRef = useRef<string | null>(null);
  const lastDriveRef = useRef<string | null>(null);
  const pushCombinedStatusRef = useRef<() => void>(() => {});

  useEffect(() => {
    onOpenBackupsRef.current = onOpenBackups;
  }, [onOpenBackups]);

  useEffect(() => {
    const db = getAppDb();
    const pushCombinedStatus = () => {
      setBackupReminderSource({
        lastBackupAt: computeLatestBackupTimestamp(lastLocalRef.current, lastDriveRef.current),
        daysThreshold: 7,
        actionLabel: 'Open Backups',
        onAction: () => {
          onOpenBackupsRef.current();
        },
      });
    };
    pushCombinedStatusRef.current = pushCombinedStatus;

    let active = true;
    void readLastLocalBackupAt(db).then((iso) => {
      if (active) {
        lastLocalRef.current = iso;
        pushCombinedStatus();
      }
    });
    const unsubLocal = subscribeToLocalBackupTimestamp((iso) => {
      lastLocalRef.current = iso;
      pushCombinedStatus();
    });
    const unsubDrive = subscribeToDriveBackupTimestamp((iso) => {
      lastDriveRef.current = iso;
      pushCombinedStatus();
    });
    return () => {
      active = false;
      pushCombinedStatusRef.current = () => {};
      unsubLocal();
      unsubDrive();
      setBackupReminderSource(null);
    };
  }, [setBackupReminderSource]);

  // Fetch server-only Drive lastBackupAt metadata when online & authenticated (never blocks offline).
  useEffect(() => {
    if (!isOnline || authStatus !== 'authenticated') {
      return undefined;
    }
    let active = true;
    const driveApi = createDriveApiClient();
    void driveApi
      .getStatus()
      .then((status) => {
        if (!active) {
          return;
        }
        lastDriveRef.current = status.connected ? status.lastBackupAt : null;
        pushCombinedStatusRef.current();
      })
      .catch(() => {
        // Non-fatal: falls back cleanly to local backup timestamp.
      });
    return () => {
      active = false;
    };
  }, [isOnline, authStatus]);

  // Throttled >30-day safe child-before-parent auto-purge (local always, cloud when online & auth'd).
  useEffect(() => {
    void runAutoPurgeSweep(getDefaultSyncOutbox(), getAppDb(), createSyncApiClient(), {
      isOnline,
      isAuthenticated: authStatus === 'authenticated',
    }).catch(() => {
      // Non-fatal: retried on next launch or manual cleanup button in Trash.
    });
  }, [isOnline, authStatus]);

  return null;
}

function WorkspaceRouter() {
  const {
    state: { status },
    meta: { canAccessLocalApp },
  } = useAuth();
  const [activeRoute, setActiveRoute] = useState<AppRouteId>(() =>
    resolveRouteId(window.location.pathname),
  );
  const [locationSearch, setLocationSearch] = useState<string>(() => window.location.search);
  const [reAuthOpen, setReAuthOpen] = useState(false);
  const [searchFocusSignal, setSearchFocusSignal] = useState(0);

  useEffect(() => {
    const onPopState = () => {
      setActiveRoute(resolveRouteId(window.location.pathname));
      setLocationSearch(window.location.search);
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  const navigate = useCallback(
    (routeId: AppRouteId, searchOverride?: Record<string, string | null>) => {
      const target = getRouteDefinition(routeId);
      const params = new URLSearchParams(window.location.search);
      if (routeId !== 'settings') {
        params.delete('section');
        params.delete('rule');
      }
      if (routeId !== 'wallets') {
        params.delete('tab');
        params.delete('student');
        params.delete('contact');
        params.delete('debt');
      }
      if (routeId !== 'analytics') {
        params.delete('window');
      }
      if (searchOverride !== undefined) {
        for (const [key, value] of Object.entries(searchOverride)) {
          if (value === null) {
            params.delete(key);
          } else {
            params.set(key, value);
          }
        }
      }
      const queryString = params.toString();
      const search = queryString.length > 0 ? `?${queryString}` : '';
      const nextUrl = `${target.path}${search}${window.location.hash}`;
      const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextUrl !== currentUrl) {
        window.history.pushState(window.history.state, '', nextUrl);
      }
      setActiveRoute(routeId);
      setLocationSearch(search);
      window.scrollTo({ top: 0 });
    },
    [],
  );

  const handleFocusSearch = useCallback(() => {
    if (activeRoute !== 'history') {
      navigate('history');
    }
    setSearchFocusSignal((n) => n + 1);
  }, [activeRoute, navigate]);

  const parsedSearch = new URLSearchParams(locationSearch);
  const rawSection = parsedSearch.get('section');
  const settingsSection: SettingsSection =
    rawSection === 'categories' ||
    rawSection === 'recurring' ||
    rawSection === 'goals' ||
    rawSection === 'reminders' ||
    rawSection === 'security' ||
    rawSection === 'trash' ||
    rawSection === 'backups'
      ? rawSection
      : 'general';
  const focusRuleId = parsedSearch.get('rule');
  const rawWalletsTab = parsedSearch.get('tab');
  const walletsTab: WalletsSubTab =
    rawWalletsTab === 'savings' ||
    rawWalletsTab === 'tuition' ||
    rawWalletsTab === 'receivables' ||
    rawWalletsTab === 'payables' ||
    rawWalletsTab === 'settled'
      ? rawWalletsTab
      : 'overview';
  const focusStudentId = parsedSearch.get('student');
  const focusContactId = parsedSearch.get('contact');
  const focusDebtEntryId = parsedSearch.get('debt');
  const analyticsWindow: 6 | 12 = parsedSearch.get('window') === '12' ? 12 : 6;

  const routeTitle = getRouteDefinition(activeRoute).pageTitle;
  useDocumentTitle(canAccessLocalApp ? `${routeTitle} · FinPulse` : 'Sign In · FinPulse');

  if (status === 'bootstrapping' && !canAccessLocalApp) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[var(--surface-canvas)] text-[var(--text-primary)]"
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]">
          <BrandMark className="h-6 w-6" />
        </div>
        <p className="text-sm text-[var(--text-muted)]">Loading workspace…</p>
      </div>
    );
  }

  if (!canAccessLocalApp) {
    return (
      <>
        <SignInView />
        <SwUpdateToast />
      </>
    );
  }

  return (
    <PinLockProvider>
      <PreferencesProvider>
        <WorkspaceAuthenticatedProviders
          activeRoute={activeRoute}
          routeTitle={routeTitle}
          settingsSection={settingsSection}
          focusRuleId={focusRuleId}
          walletsTab={walletsTab}
          focusStudentId={focusStudentId}
          focusContactId={focusContactId}
          focusDebtEntryId={focusDebtEntryId}
          analyticsWindow={analyticsWindow}
          searchFocusSignal={searchFocusSignal}
          reAuthOpen={reAuthOpen}
          onReAuthOpenChange={setReAuthOpen}
          onFocusSearch={handleFocusSearch}
          onNavigate={navigate}
        />
      </PreferencesProvider>
    </PinLockProvider>
  );
}

function WorkspaceAuthenticatedProviders({
  activeRoute,
  routeTitle,
  settingsSection,
  focusRuleId,
  walletsTab,
  focusStudentId,
  focusContactId,
  focusDebtEntryId,
  analyticsWindow,
  searchFocusSignal,
  reAuthOpen,
  onReAuthOpenChange,
  onFocusSearch,
  onNavigate,
}: {
  activeRoute: AppRouteId;
  routeTitle: string;
  settingsSection: SettingsSection;
  focusRuleId: string | null;
  walletsTab: WalletsSubTab;
  focusStudentId: string | null;
  focusContactId: string | null;
  focusDebtEntryId: string | null;
  analyticsWindow: 6 | 12;
  searchFocusSignal: number;
  reAuthOpen: boolean;
  onReAuthOpenChange: (open: boolean) => void;
  onFocusSearch: () => void;
  onNavigate: (routeId: AppRouteId, searchOverride?: Record<string, string | null>) => void;
}) {
  const {
    state: { locked: pinLocked },
  } = usePinLock();
  const { data: contacts } = useContacts();
  const { data: debtEntries } = useDebtEntries();

  useDocumentTitle(pinLocked ? 'Locked · FinPulse' : `${routeTitle} · FinPulse`);

  const linkCallbacks = useMemo<TransactionLinkCallbacks>(
    () => ({
      onInspectLinkedTuition: (studentId: string) => {
        onNavigate('wallets', {
          tab: 'tuition',
          student: studentId,
          contact: null,
          debt: null,
        });
      },
      onInspectLinkedDebt: (contactId: string, debtEntryId: string) => {
        const partitioned = partitionContactsByStatus(contacts, debtEntries);
        const tab: WalletsSubTab = partitioned.settled.some((c) => c.contactId === contactId)
          ? 'settled'
          : partitioned.payables.some((c) => c.contactId === contactId)
            ? 'payables'
            : 'receivables';
        onNavigate('wallets', {
          tab,
          contact: contactId,
          debt: debtEntryId,
          student: null,
        });
      },
      onInspectLinkedRecurring: (ruleId: string) => {
        onNavigate('settings', {
          section: 'recurring',
          rule: ruleId,
        });
      },
    }),
    [contacts, debtEntries, onNavigate],
  );

  return (
    <>
      <div inert={pinLocked} aria-hidden={pinLocked ? true : undefined} className="min-h-screen">
        <UndoToastProvider>
          <TransactionLinksContext value={linkCallbacks}>
            <TransferDrawerProvider>
              <IncomeDrawerProvider>
                <QuickAddProvider>
                  <RecurringProvider>
                    <ReviewRitualProvider
                      onOpenGoals={() => {
                        onNavigate('settings', { section: 'goals', rule: null });
                      }}
                    >
                      <ReminderEngineProvider>
                        <Phase11MaintenanceBridge
                          onOpenBackups={() => {
                            onNavigate('settings', { section: 'backups', rule: null });
                          }}
                        />
                        <OnboardingGate>
                          <AppShell
                            activeRoute={activeRoute}
                            onNavigate={(routeId) => {
                              onNavigate(routeId);
                            }}
                            onFocusSearch={onFocusSearch}
                            reAuthOpen={reAuthOpen}
                            onReAuthOpenChange={onReAuthOpenChange}
                            syncControlSlot={
                              <SyncStatusControl
                                onRequestReAuth={() => {
                                  onReAuthOpenChange(true);
                                }}
                              />
                            }
                          >
                            <RouteContent
                              routeId={activeRoute}
                              settingsSection={settingsSection}
                              focusRuleId={focusRuleId}
                              walletsTab={walletsTab}
                              focusStudentId={focusStudentId}
                              focusContactId={focusContactId}
                              focusDebtEntryId={focusDebtEntryId}
                              analyticsWindow={analyticsWindow}
                              searchFocusSignal={searchFocusSignal}
                              onRequestReAuth={() => {
                                onReAuthOpenChange(true);
                              }}
                              onNavigate={onNavigate}
                            />
                          </AppShell>
                        </OnboardingGate>
                      </ReminderEngineProvider>
                    </ReviewRitualProvider>
                  </RecurringProvider>
                </QuickAddProvider>
              </IncomeDrawerProvider>
            </TransferDrawerProvider>
          </TransactionLinksContext>
          <SwUpdateToast />
        </UndoToastProvider>
      </div>
      <PinLockOverlay />
    </>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <PrivacyMaskProvider>
        <MonthProvider>
          <KeyboardShortcutsProvider>
            <AuthProvider>
              <SyncProvider>
                <WorkspaceRouter />
              </SyncProvider>
            </AuthProvider>
          </KeyboardShortcutsProvider>
        </MonthProvider>
      </PrivacyMaskProvider>
    </ThemeProvider>
  );
}

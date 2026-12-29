import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from './auth/auth-context';
import { AuthProvider } from './auth/AuthProvider';
import { BrandMark } from './components/Icons';
import { SignInView } from './components/SignInView';
import { SwUpdateToast } from './components/SwUpdateToast';
import { SyncStatusControl } from './components/SyncStatusControl';
import { partitionContactsByStatus } from './features/debts/debt-service';
import { IncomeDrawerProvider } from './features/income/IncomeDrawerProvider';
import { OnboardingGate } from './features/onboarding/OnboardingGate';
import { RecurringProvider } from './features/recurring/RecurringProvider';
import { ReminderEngineProvider } from './features/reminders/ReminderEngineProvider';
import { ReviewRitualProvider } from './features/review/ReviewRitualProvider';
import { QuickAddProvider } from './features/transactions/QuickAddProvider';
import {
  TransactionLinksContext,
  type TransactionLinkCallbacks,
} from './features/transactions/transaction-hooks';
import { UndoToastProvider } from './features/transactions/UndoToastProvider';
import { TransferDrawerProvider } from './features/transfers/TransferDrawerProvider';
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
import { SyncProvider } from './sync/SyncProvider';
import { ThemeProvider } from './theme/ThemeProvider';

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
    rawSection === 'reminders'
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
    return <SignInView />;
  }

  return (
    <PreferencesProvider>
      <UndoToastProvider>
        <WorkspaceAuthenticatedProviders
          activeRoute={activeRoute}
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
      </UndoToastProvider>
    </PreferencesProvider>
  );
}

function WorkspaceAuthenticatedProviders({
  activeRoute,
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
  const { data: contacts } = useContacts();
  const { data: debtEntries } = useDebtEntries();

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
                <SwUpdateToast />
              </SyncProvider>
            </AuthProvider>
          </KeyboardShortcutsProvider>
        </MonthProvider>
      </PrivacyMaskProvider>
    </ThemeProvider>
  );
}

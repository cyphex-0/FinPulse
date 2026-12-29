import { useCallback, useEffect, useState } from 'react';
import { useAuth } from './auth/auth-context';
import { AuthProvider } from './auth/AuthProvider';
import { BrandMark } from './components/Icons';
import { SignInView } from './components/SignInView';
import { SwUpdateToast } from './components/SwUpdateToast';
import { SyncStatusControl } from './components/SyncStatusControl';
import { OnboardingGate } from './features/onboarding/OnboardingGate';
import { QuickAddProvider } from './features/transactions/QuickAddProvider';
import { UndoToastProvider } from './features/transactions/UndoToastProvider';
import { TransferDrawerProvider } from './features/transfers/TransferDrawerProvider';
import { MonthProvider } from './month/MonthProvider';
import { PreferencesProvider } from './preferences/PreferencesProvider';
import { useDocumentTitle } from './privacy/privacy-context';
import { PrivacyMaskProvider } from './privacy/PrivacyMaskProvider';
import { getRouteDefinition, resolveRouteId, type AppRouteId } from './routes/route-config';
import { RouteContent } from './routes/StubViews';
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

  const settingsSection =
    new URLSearchParams(locationSearch).get('section') === 'categories' ? 'categories' : 'general';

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
        <TransferDrawerProvider>
          <QuickAddProvider>
            <OnboardingGate>
              <AppShell
                activeRoute={activeRoute}
                onNavigate={(routeId) => {
                  navigate(routeId);
                }}
                onFocusSearch={handleFocusSearch}
                reAuthOpen={reAuthOpen}
                onReAuthOpenChange={setReAuthOpen}
                syncControlSlot={
                  <SyncStatusControl
                    onRequestReAuth={() => {
                      setReAuthOpen(true);
                    }}
                  />
                }
              >
                <RouteContent
                  routeId={activeRoute}
                  settingsSection={settingsSection}
                  searchFocusSignal={searchFocusSignal}
                  onNavigate={navigate}
                />
              </AppShell>
            </OnboardingGate>
          </QuickAddProvider>
        </TransferDrawerProvider>
      </UndoToastProvider>
    </PreferencesProvider>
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

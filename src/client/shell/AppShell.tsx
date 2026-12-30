import { useCallback, useState, type MouseEvent, type ReactNode } from 'react';
import { useAuth } from '../auth/auth-context';
import { hasOpenOverlay } from '../components/overlay-stack';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import {
  AlertCircleIcon,
  AnalyticsIcon,
  BrandMark,
  EyeIcon,
  EyeOffIcon,
  HistoryIcon,
  HomeIcon,
  KeyboardIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  SidebarCollapseIcon,
  SidebarExpandIcon,
  SunIcon,
  WalletsIcon,
  SettingsIcon,
  XIcon,
} from '../components/Icons';
import { MonthSwitcher } from '../components/MonthSwitcher';
import { QuickSearchTrigger } from '../components/QuickSearchTrigger';
import { SyncBadge, type SyncBadgeProps } from '../components/SyncBadge';
import { useIncomeDrawer } from '../features/income/income-context';
import { useQuickAdd } from '../features/transactions/quick-add-context';
import { useTransferDrawer } from '../features/transfers/transfer-context';
import { usePrivacyMask } from '../privacy/privacy-context';
import { APP_ROUTES, getRouteDefinition, type AppRouteId } from '../routes/route-config';
import {
  formatShortcutKeycap,
  SHORTCUT_DESCRIPTIONS,
  SHORTCUT_KEYS,
  useShortcut,
} from '../shortcuts/shortcuts-context';
import {
  UI_MIRROR_KEYS,
  safeReadStorageMirror,
  safeWriteStorageMirror,
} from '../storage/local-state';
import { useTheme } from '../theme/theme-context';

export interface AppShellProps {
  activeRoute: AppRouteId;
  onNavigate: (routeId: AppRouteId) => void;
  /** Navigates to History and focuses the live offline search input (`/` shortcut). */
  onFocusSearch?: () => void;
  /** Extension slot for Phase 4 live sync status coordinator. */
  syncBadgeOverride?: SyncBadgeProps;
  /** Interactive Sync Status Badge + popover control (Phase 4). */
  syncControlSlot?: ReactNode;
  /** Optional controlled state for the inline cloud re-authentication dialog. */
  reAuthOpen?: boolean;
  onReAuthOpenChange?: (open: boolean) => void;
  /** Extension slot for Phase 11 local PIN lock overlay. */
  pinOverlaySlot?: ReactNode;
  /** Marks background app shell inert/hidden from assistive tech while PIN locked. */
  shellContentInert?: boolean;
  children: ReactNode;
}

function NavIcon({ routeId, className }: { routeId: AppRouteId; className?: string }) {
  switch (routeId) {
    case 'home':
      return <HomeIcon className={className} />;
    case 'history':
      return <HistoryIcon className={className} />;
    case 'analytics':
      return <AnalyticsIcon className={className} />;
    case 'wallets':
      return <WalletsIcon className={className} />;
    case 'settings':
      return <SettingsIcon className={className} />;
  }
}

function getInitialSidebarCollapsed(): boolean {
  const saved = safeReadStorageMirror(UI_MIRROR_KEYS.sidebarCollapsed);
  if (saved === '1') {
    return true;
  }
  if (saved === '0') {
    return false;
  }
  // Tablet defaults collapsed; wide desktop defaults expanded.
  return typeof window !== 'undefined' && window.innerWidth < 1024;
}

function getThemeLabel(preference: 'system' | 'light' | 'dark'): string {
  if (preference === 'light') {
    return 'Light';
  }
  if (preference === 'dark') {
    return 'Dark';
  }
  return 'System';
}

export function AppShell({
  activeRoute,
  onNavigate,
  onFocusSearch,
  syncBadgeOverride,
  syncControlSlot,
  reAuthOpen: controlledReAuthOpen,
  onReAuthOpenChange,
  pinOverlaySlot,
  shellContentInert = false,
  children,
}: AppShellProps) {
  const {
    state: { status: authStatus, profile, isOnline, isSigningOut, isSubmitting, error: authError },
    actions: { signOut, signInWithGoogleIdToken, clearError },
  } = useAuth();
  const {
    state: { isMasked },
    actions: { toggle: togglePrivacyMask },
  } = usePrivacyMask();
  const {
    state: { preference: themePreference },
    actions: { cyclePreference: cycleTheme },
  } = useTheme();
  const { openNewTransfer } = useTransferDrawer();
  const {
    actions: { openNewExpense },
  } = useQuickAdd();
  const {
    actions: { openNewIncome },
  } = useIncomeDrawer();

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(getInitialSidebarCollapsed);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [internalReAuthOpen, setInternalReAuthOpen] = useState(false);
  const reAuthOpen = controlledReAuthOpen ?? internalReAuthOpen;
  const setReAuthOpen = useCallback(
    (next: boolean) => {
      if (onReAuthOpenChange !== undefined) {
        onReAuthOpenChange(next);
      } else {
        setInternalReAuthOpen(next);
      }
    },
    [onReAuthOpenChange],
  );
  const showReAuthDialog = reAuthOpen && authStatus !== 'authenticated';

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      safeWriteStorageMirror(UI_MIRROR_KEYS.sidebarCollapsed, next ? '1' : '0');
      return next;
    });
  }, []);

  // Active Phase 2 shortcuts (all strictly suppressed inside editable inputs).
  useShortcut('p', () => {
    togglePrivacyMask();
  });
  useShortcut('/', () => {
    if (hasOpenOverlay()) {
      return;
    }
    if (onFocusSearch !== undefined) {
      onFocusSearch();
    } else {
      onNavigate('history');
    }
  });
  useShortcut('Escape', () => {
    if (hasOpenOverlay()) {
      return;
    }
    if (reAuthOpen) {
      setReAuthOpen(false);
    } else if (shortcutsOpen) {
      setShortcutsOpen(false);
    }
  });
  useShortcut('n', () => {
    if (hasOpenOverlay()) {
      return;
    }
    openNewExpense();
  });
  useShortcut('i', () => {
    if (hasOpenOverlay()) {
      return;
    }
    openNewIncome();
  });
  useShortcut('t', () => {
    if (hasOpenOverlay()) {
      return;
    }
    openNewTransfer();
  });

  const handleLinkClick = (event: MouseEvent<HTMLAnchorElement>, routeId: AppRouteId) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    onNavigate(routeId);
  };

  const resolvedSyncProps: SyncBadgeProps =
    syncBadgeOverride !== undefined
      ? syncBadgeOverride
      : !isOnline || authStatus === 'offline_local'
        ? {
            status: 'offline',
            labelOverride: 'Offline',
            detailText: 'Offline — local reads and writes remain available.',
          }
        : authStatus === 'session_expired'
          ? {
              status: 'error',
              labelOverride: 'Re-auth needed',
              detailText:
                'Cloud session expired. Tap to sign in again; local access stays unlocked.',
              onAction: () => {
                setReAuthOpen(true);
              },
            }
          : {
              status: 'synced',
              labelOverride: 'Synced',
              detailText: 'Connected to FinPulse cloud sync.',
            };

  const activeRouteDef = getRouteDefinition(activeRoute);

  return (
    <div className="min-h-screen bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      <div
        inert={shellContentInert}
        aria-hidden={shellContentInert ? true : undefined}
        className="flex min-h-screen"
      >
        <a href="#main-content" className="fp-skip-link">
          Skip to main content
        </a>

        {/* Desktop & Tablet Collapsible Sidebar */}
        <aside
          aria-label="Primary navigation"
          className={`hidden shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--surface-panel)] transition-[width] duration-200 md:sticky md:top-0 md:flex md:h-screen ${
            sidebarCollapsed ? 'w-[68px]' : 'w-60'
          }`}
        >
          <div
            className={`flex h-16 items-center border-b border-[var(--border-subtle)] px-3 ${
              sidebarCollapsed ? 'justify-center' : 'justify-between gap-2'
            }`}
          >
            <a
              href="/"
              onClick={(event) => {
                handleLinkClick(event, 'home');
              }}
              aria-label="FinPulse Home"
              className="flex min-w-0 items-center gap-2.5 rounded-lg p-1 text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]">
                <BrandMark className="h-5 w-5" />
              </span>
              {sidebarCollapsed ? null : (
                <span translate="no" className="truncate text-base font-semibold tracking-tight">
                  FinPulse
                </span>
              )}
            </a>
          </div>

          <nav className="flex flex-1 flex-col gap-1 p-2.5" aria-label="Workspace sections">
            {APP_ROUTES.map((route) => {
              const isActive = route.id === activeRoute;
              return (
                <a
                  key={route.id}
                  href={route.path}
                  onClick={(event) => {
                    handleLinkClick(event, route.id);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  title={sidebarCollapsed ? route.label : undefined}
                  aria-label={sidebarCollapsed ? route.label : undefined}
                  className={`flex h-10 items-center rounded-lg text-sm font-medium transition-colors ${
                    sidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-3'
                  } ${
                    isActive
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <NavIcon routeId={route.id} className="h-5 w-5 shrink-0" />
                  {sidebarCollapsed ? null : <span className="truncate">{route.label}</span>}
                </a>
              );
            })}
          </nav>

          <div className="space-y-1 border-t border-[var(--border-subtle)] p-2.5">
            <button
              type="button"
              onClick={cycleTheme}
              title={`Theme: ${getThemeLabel(themePreference)} (click to switch)`}
              aria-label={`Theme: ${getThemeLabel(themePreference)}. Click to cycle theme`}
              className={`flex h-9 w-full items-center rounded-lg text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] ${
                sidebarCollapsed ? 'justify-center px-0' : 'gap-2.5 px-3'
              }`}
            >
              {themePreference === 'light' ? (
                <SunIcon className="h-4 w-4 shrink-0" />
              ) : themePreference === 'dark' ? (
                <MoonIcon className="h-4 w-4 shrink-0" />
              ) : (
                <MonitorIcon className="h-4 w-4 shrink-0" />
              )}
              {sidebarCollapsed ? null : (
                <span className="truncate">Theme: {getThemeLabel(themePreference)}</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setShortcutsOpen(true);
              }}
              title="Keyboard shortcuts"
              aria-label="Keyboard shortcuts"
              className={`flex h-9 w-full items-center rounded-lg text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] ${
                sidebarCollapsed ? 'justify-center px-0' : 'gap-2.5 px-3'
              }`}
            >
              <KeyboardIcon className="h-4 w-4 shrink-0" />
              {sidebarCollapsed ? null : <span className="truncate">Shortcuts</span>}
            </button>

            <button
              type="button"
              onClick={toggleSidebar}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className={`flex h-9 w-full items-center rounded-lg text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] ${
                sidebarCollapsed ? 'justify-center px-0' : 'gap-2.5 px-3'
              }`}
            >
              {sidebarCollapsed ? (
                <SidebarExpandIcon className="h-4 w-4 shrink-0" />
              ) : (
                <SidebarCollapseIcon className="h-4 w-4 shrink-0" />
              )}
              {sidebarCollapsed ? null : <span className="truncate">Collapse</span>}
            </button>

            {profile !== null ? (
              <div
                className={`mt-2 flex items-center border-t border-[var(--border-subtle)] pt-2.5 ${
                  sidebarCollapsed ? 'justify-center' : 'justify-between gap-2 px-1'
                }`}
              >
                {sidebarCollapsed ? null : (
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {profile.displayName}
                    </p>
                    <p className="truncate text-[11px] text-[var(--text-muted)]">{profile.email}</p>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    void signOut();
                  }}
                  disabled={!isOnline || isSigningOut}
                  title={
                    isOnline
                      ? 'Sign out'
                      : 'Connect to the internet to sign out safely without losing offline access.'
                  }
                  aria-label={isOnline ? 'Sign out' : 'Sign out unavailable while offline'}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <LogOutIcon className="h-4 w-4" />
                </button>
              </div>
            ) : null}
          </div>
        </aside>

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex min-h-16 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 pt-[env(safe-area-inset-top)] sm:gap-3 sm:px-5 lg:px-6">
            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              <a
                href="/"
                onClick={(event) => {
                  handleLinkClick(event, 'home');
                }}
                aria-label="FinPulse Home"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-soft-fg)] md:hidden"
              >
                <BrandMark className="h-5 w-5" />
              </a>
              <MonthSwitcher />
              <span className="hidden truncate text-sm font-medium text-[var(--text-muted)] xl:inline">
                {activeRouteDef.pageTitle}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              {syncControlSlot !== undefined ? (
                syncControlSlot
              ) : (
                <SyncBadge {...resolvedSyncProps} />
              )}

              <button
                type="button"
                onClick={togglePrivacyMask}
                aria-pressed={isMasked}
                aria-label={isMasked ? 'Show monetary amounts' : 'Hide monetary amounts'}
                title={isMasked ? 'Show amounts (P)' : 'Hide amounts (P)'}
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                  isMasked
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {isMasked ? <EyeOffIcon className="h-4 w-4" /> : <EyeIcon className="h-4 w-4" />}
              </button>

              <QuickSearchTrigger
                onOpen={() => {
                  if (onFocusSearch !== undefined) {
                    onFocusSearch();
                  } else {
                    onNavigate('history');
                  }
                }}
              />
            </div>
          </header>

          {/* Non-blocking Re-Authentication Banner strictly for cloud actions */}
          {authStatus === 'session_expired' ? (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-4 py-2.5 text-xs text-[var(--status-amber-fg)] sm:px-6"
            >
              <div className="flex min-w-0 items-center gap-2">
                <AlertCircleIcon className="h-4 w-4 shrink-0" />
                <p className="font-medium">
                  Cloud session expired — your local workspace stays unlocked and editable. Sign in
                  to resume cloud actions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReAuthOpen(true);
                }}
                className="shrink-0 rounded-md border border-[var(--status-amber-border)] bg-[var(--surface-elevated)] px-3 py-1 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
              >
                Sign In Again
              </button>
            </div>
          ) : null}

          <main
            id="main-content"
            tabIndex={-1}
            className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:px-6 md:pt-6 md:pb-10"
          >
            {children}
          </main>
        </div>

        {/* Mobile Fixed 5-Tab Bottom Navigation Bar */}
        <nav
          aria-label="Mobile navigation"
          className="fixed right-0 bottom-0 left-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)] pb-[env(safe-area-inset-bottom)] md:hidden"
        >
          <div className="grid grid-cols-5">
            {APP_ROUTES.map((route) => {
              const isActive = route.id === activeRoute;
              return (
                <a
                  key={route.id}
                  href={route.path}
                  onClick={(event) => {
                    handleLinkClick(event, route.id);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex min-h-[56px] flex-col items-center justify-center gap-1 px-1 py-1.5 text-[11px] font-medium transition-colors ${
                    isActive
                      ? 'text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <NavIcon routeId={route.id} className="h-5 w-5 shrink-0" />
                  <span className="truncate">{route.mobileLabel}</span>
                </a>
              );
            })}
          </div>
        </nav>

        {/* Keyboard Shortcuts Reference Dialog */}
        {shortcutsOpen ? (
          <div
            role="presentation"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 px-4"
            onClick={() => {
              setShortcutsOpen(false);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="shortcuts-dialog-title"
              onClick={(event) => {
                event.stopPropagation();
              }}
              className="fp-overlay-scroll fp-popover-shadow max-h-[85vh] w-full max-w-sm overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5"
            >
              <div className="flex items-center justify-between gap-3">
                <h2
                  id="shortcuts-dialog-title"
                  className="text-base font-semibold text-[var(--text-primary)]"
                >
                  Keyboard Shortcuts
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setShortcutsOpen(false);
                  }}
                  aria-label="Close keyboard shortcuts"
                  className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <XIcon className="h-4 w-4" />
                </button>
              </div>
              <ul className="mt-4 divide-y divide-[var(--border-subtle)]">
                {SHORTCUT_KEYS.map((key) => (
                  <li key={key} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <span className="text-[var(--text-secondary)]">
                      {SHORTCUT_DESCRIPTIONS[key]}
                    </span>
                    <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2 py-0.5 font-sans text-xs font-semibold text-[var(--text-primary)]">
                      {formatShortcutKeycap(key)}
                    </kbd>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-[var(--text-muted)]">
                Shortcuts stay inactive while typing inside inputs, textareas, or selects.
              </p>
            </div>
          </div>
        ) : null}

        {/* Inline Cloud Re-Authentication Dialog (never locks out local workspace) */}
        {showReAuthDialog ? (
          <div
            role="presentation"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 px-4"
            onClick={() => {
              setReAuthOpen(false);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="reauth-dialog-title"
              onClick={(event) => {
                event.stopPropagation();
              }}
              className="fp-overlay-scroll fp-popover-shadow max-h-[85vh] w-full max-w-sm overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5"
            >
              <div className="flex items-center justify-between gap-3">
                <h2
                  id="reauth-dialog-title"
                  className="text-base font-semibold text-[var(--text-primary)]"
                >
                  Renew Cloud Session
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setReAuthOpen(false);
                  }}
                  aria-label="Close sign-in dialog"
                  className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <XIcon className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-2 text-sm text-[var(--text-secondary)]">
                Sign in with your authorized Google account to renew your session. Your local data
                is untouched.
              </p>
              {authError !== null ? (
                <div
                  role="alert"
                  className="mt-3 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
                >
                  <p>{authError}</p>
                  <button
                    type="button"
                    onClick={clearError}
                    className="mt-1 font-semibold underline"
                  >
                    Dismiss
                  </button>
                </div>
              ) : null}
              <div className="mt-4">
                <GoogleSignInButton
                  disabled={isSubmitting || !isOnline}
                  onCredential={(idToken) => {
                    void signInWithGoogleIdToken(idToken).then((result) => {
                      if (result.ok) {
                        setReAuthOpen(false);
                      }
                    });
                  }}
                />
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* Extension slot for Phase 11 local PIN lock overlay */}
      {pinOverlaySlot !== undefined ? pinOverlaySlot : null}
    </div>
  );
}

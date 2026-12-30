import { lazy, Suspense } from 'react';
import { ChartErrorBoundary } from '../features/analytics/ChartErrorBoundary';
import type { TrendWindow } from '../features/analytics/analytics-types';
import { HomeDashboardView } from '../features/dashboard/HomeDashboardView';
import { HistoryView } from '../features/history/HistoryView';
import { SettingsView, type SettingsSection } from '../features/settings/SettingsView';
import { WalletsView, type WalletsSubTab } from '../features/wallets/WalletsView';
import type { AppRouteId } from './route-config';

export type { SettingsSection };

const AnalyticsViewLazy = lazy(() =>
  import('../features/analytics/AnalyticsView').then((mod) => ({
    default: mod.AnalyticsView,
  })),
);

const analyticsRouteSkeleton = (
  <div role="status" aria-live="polite" className="space-y-4">
    <span className="sr-only">Loading analytics…</span>
    <div className="h-24 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <div className="h-64 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
      <div className="h-64 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
    </div>
  </div>
);

export function RouteContent({
  routeId,
  settingsSection,
  focusRuleId = null,
  walletsTab = 'overview',
  focusStudentId = null,
  focusContactId = null,
  focusDebtEntryId = null,
  analyticsWindow = 6,
  searchFocusSignal = 0,
  onRequestReAuth,
  onNavigate,
}: {
  routeId: AppRouteId;
  settingsSection: SettingsSection;
  focusRuleId?: string | null;
  walletsTab?: WalletsSubTab;
  focusStudentId?: string | null;
  focusContactId?: string | null;
  focusDebtEntryId?: string | null;
  analyticsWindow?: TrendWindow;
  searchFocusSignal?: number;
  onRequestReAuth?: () => void;
  onNavigate: (routeId: AppRouteId, searchOverride?: Record<string, string | null>) => void;
}) {
  switch (routeId) {
    case 'home':
      return (
        <HomeDashboardView
          onOpenCategories={() => {
            onNavigate('settings', { section: 'categories', rule: null });
          }}
          onOpenGoals={() => {
            onNavigate('settings', { section: 'goals', rule: null });
          }}
          onOpenRecurring={() => {
            onNavigate('settings', { section: 'recurring', rule: null });
          }}
          onOpenTuition={() => {
            onNavigate('wallets', { tab: 'tuition', student: null, contact: null, debt: null });
          }}
          onOpenReminders={() => {
            onNavigate('settings', { section: 'reminders', rule: null });
          }}
          onOpenWallets={() => {
            onNavigate('wallets', { tab: null, student: null, contact: null, debt: null });
          }}
          onOpenSavings={() => {
            onNavigate('wallets', { tab: 'savings', student: null, contact: null, debt: null });
          }}
        />
      );
    case 'history':
      return <HistoryView searchFocusSignal={searchFocusSignal} />;
    case 'analytics':
      return (
        <ChartErrorBoundary title="Analytics could not be loaded.">
          <Suspense fallback={analyticsRouteSkeleton}>
            <AnalyticsViewLazy
              trendWindow={analyticsWindow}
              onSelectTrendWindow={(nextWindow) => {
                onNavigate('analytics', {
                  window: nextWindow === 6 ? null : '12',
                });
              }}
              onOpenCategories={() => {
                onNavigate('settings', { section: 'categories', rule: null });
              }}
              onOpenGoals={() => {
                onNavigate('settings', { section: 'goals', rule: null });
              }}
            />
          </Suspense>
        </ChartErrorBoundary>
      );
    case 'wallets':
      return (
        <WalletsView
          activeTab={walletsTab}
          focusStudentId={focusStudentId}
          focusContactId={focusContactId}
          focusDebtEntryId={focusDebtEntryId}
          onSelectTab={(nextTab) => {
            onNavigate('wallets', {
              tab: nextTab === 'overview' ? null : nextTab,
              student: null,
              contact: null,
              debt: null,
            });
          }}
          onClearFocus={() => {
            onNavigate('wallets', {
              student: null,
              contact: null,
              debt: null,
            });
          }}
          onOpenCategories={() => {
            onNavigate('settings', { section: 'categories', rule: null });
          }}
          onOpenSettings={() => {
            onNavigate('settings');
          }}
          onOpenGoals={() => {
            onNavigate('settings', { section: 'goals', rule: null });
          }}
          onSearchHistory={(query) => {
            onNavigate('history', { q: query, range: 'all' });
          }}
        />
      );
    case 'settings':
      return (
        <SettingsView
          section={settingsSection}
          focusRuleId={focusRuleId}
          {...(onRequestReAuth !== undefined ? { onRequestReAuth } : {})}
          onSelectSection={(nextSection) => {
            onNavigate('settings', {
              section: nextSection === 'general' ? null : nextSection,
              rule: null,
            });
          }}
        />
      );
  }
}

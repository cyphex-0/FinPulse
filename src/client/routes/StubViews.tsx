import { useMemo, useState } from 'react';
import { useAuth } from '../auth/auth-context';
import {
  AlertCircleIcon,
  EyeIcon,
  EyeOffIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  PlusIcon,
  ShieldIcon,
  SunIcon,
} from '../components/Icons';
import { MoneyAmount } from '../components/MoneyAmount';
import { CategoriesView } from '../features/categories/CategoriesView';
import { GoalAlertCard } from '../features/goals/GoalAlertCard';
import { GoalsView } from '../features/goals/GoalsView';
import { HistoryView } from '../features/history/HistoryView';
import { updateIncludeDirectRepaymentsInMonthlySavings } from '../features/income/income-service';
import { useOnboarding } from '../features/onboarding/onboarding-context';
import { RecurringView } from '../features/recurring/RecurringView';
import { UpcomingBillsTuitionStrip } from '../features/recurring/UpcomingBillsTuitionStrip';
import { ReminderBannerContainer } from '../features/reminders/ReminderBannerContainer';
import { RemindersSettingsView } from '../features/reminders/RemindersSettingsView';
import { useReviewRitual } from '../features/review/review-context';
import { ReviewRitualCard } from '../features/review/ReviewRitualCard';
import { PinnedSubCategoryTiles } from '../features/transactions/PinnedSubCategoryTiles';
import { useQuickAdd } from '../features/transactions/quick-add-context';
import { QuickTemplatesStrip } from '../features/transactions/QuickTemplatesStrip';
import { WalletsView, type WalletsSubTab } from '../features/wallets/WalletsView';
import {
  useCategories,
  useQuickTemplates,
  useTransactions,
  useTransactionSplits,
  useWallets,
} from '../hooks/useFinPulseData';
import { useMonth } from '../month/month-context';
import { usePreferences } from '../preferences/preferences-context';
import { usePrivacyMask } from '../privacy/privacy-context';
import { SHORTCUT_DESCRIPTIONS, SHORTCUT_KEYS } from '../shortcuts/shortcuts-context';
import { getAppDb } from '../storage/local-state';
import { getDefaultSyncOutbox } from '../sync/outbox';
import { useSyncBootstrap } from '../sync/sync-context';
import { useTheme } from '../theme/theme-context';
import type { AppRouteId } from './route-config';

export type SettingsSection = 'general' | 'categories' | 'recurring' | 'goals' | 'reminders';

const PRIVACY_PREVIEW_PAISA = 1250000; // ৳12,500 sample strictly for masking verification

function StubRoutePanel({
  title,
  description,
  milestoneNote,
}: {
  title: string;
  description: string;
  milestoneNote: string;
}) {
  const {
    state: { monthKey, monthLabel },
  } = useMonth();

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
          {title}
        </h1>
        <p className="mt-1 max-w-[65ch] text-sm text-[var(--text-secondary)]">{description}</p>
      </div>

      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Workspace Ready</h2>
          <span className="rounded-md bg-[var(--surface-panel)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] tabular-nums">
            {monthLabel} ({monthKey})
          </span>
        </div>
        <p className="mt-3 max-w-[65ch] text-sm leading-relaxed text-[var(--text-secondary)]">
          {milestoneNote}
        </p>
      </div>
    </section>
  );
}

function SettingsView({
  section,
  focusRuleId,
  onSelectSection,
}: {
  section: SettingsSection;
  focusRuleId: string | null;
  onSelectSection: (section: SettingsSection) => void;
}) {
  const {
    state: { status, profile, isOnline, isSigningOut, error },
    actions: { signOut, clearError, refreshSession },
  } = useAuth();
  const {
    state: { preference, resolved },
    actions: { setPreference },
  } = useTheme();
  const {
    state: { isMasked },
    actions: { toggle: togglePrivacyMask },
  } = usePrivacyMask();
  const { data: wallets, isLoaded: walletsLoaded } = useWallets();
  const { preferences } = usePreferences();
  const bootstrap = useSyncBootstrap();
  const { openOnboarding } = useOnboarding();
  const {
    actions: { openReview },
  } = useReviewRitual();
  const [acctError, setAcctError] = useState<string | null>(null);
  const includeDirectRepayments = preferences?.includeDirectRepaymentsInMonthlySavings ?? false;

  const statusText =
    status === 'authenticated'
      ? 'Authenticated'
      : status === 'session_expired'
        ? 'Session expired (local unlocked)'
        : status === 'offline_local'
          ? 'Offline (local unlocked)'
          : 'Signed out';

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            More &amp; Settings
          </h1>
          <p className="mt-1 max-w-[65ch] text-sm text-[var(--text-secondary)]">
            Manage categories, appearance, privacy masking, keyboard shortcuts, and session status.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Settings sections"
          className="inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-1"
        >
          {(
            [
              { id: 'general', label: 'General' },
              { id: 'categories', label: 'Categories' },
              { id: 'recurring', label: 'Recurring' },
              { id: 'goals', label: 'Goals' },
              { id: 'reminders', label: 'Reminders' },
            ] as const
          ).map((tab) => {
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  onSelectSection(tab.id);
                }}
                className={`h-8 rounded-lg px-3 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {section === 'categories' ? (
        <CategoriesView />
      ) : section === 'recurring' ? (
        <RecurringView focusRuleId={focusRuleId} />
      ) : section === 'goals' ? (
        <GoalsView />
      ) : section === 'reminders' ? (
        <RemindersSettingsView />
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Appearance */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Appearance</h2>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Active theme:{' '}
                <span className="font-medium capitalize text-[var(--text-secondary)]">
                  {resolved}
                </span>
              </p>
              <div
                role="radiogroup"
                aria-label="Theme selection"
                className="mt-4 grid grid-cols-3 gap-2"
              >
                {(
                  [
                    { id: 'system', label: 'System', Icon: MonitorIcon },
                    { id: 'light', label: 'Light', Icon: SunIcon },
                    { id: 'dark', label: 'Dark', Icon: MoonIcon },
                  ] as const
                ).map(({ id, label, Icon }) => {
                  const selected = preference === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        setPreference(id);
                      }}
                      className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                        selected
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                          : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Privacy Mask */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-[var(--text-primary)]">
                    Privacy Mask
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                    Replaces monetary figures with <span className="font-mono">****</span> across
                    the app and browser tab title. Press{' '}
                    <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-panel)] px-1 py-0.5 font-sans text-[11px] font-medium text-[var(--text-primary)]">
                      P
                    </kbd>{' '}
                    anytime.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={togglePrivacyMask}
                  aria-pressed={isMasked}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                    isMasked
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                      : 'border-[var(--border-strong)] bg-[var(--surface-panel)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  {isMasked ? <EyeOffIcon className="h-4 w-4" /> : <EyeIcon className="h-4 w-4" />}
                  <span>{isMasked ? 'Masked' : 'Visible'}</span>
                </button>
              </div>
              <div className="mt-4 flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3.5 py-2.5 text-sm">
                <span className="text-[var(--text-secondary)]">Mask preview</span>
                <MoneyAmount
                  paisa={PRIVACY_PREVIEW_PAISA}
                  className="font-semibold text-[var(--text-primary)]"
                />
              </div>
            </div>

            {/* Account & Session */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
              <div className="flex items-center gap-2">
                <ShieldIcon className="h-4 w-4 text-[var(--accent)]" />
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Account &amp; Offline Access
                </h2>
              </div>

              <dl className="mt-4 space-y-2.5 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--text-muted)]">Profile</dt>
                  <dd className="min-w-0 truncate font-medium text-[var(--text-primary)]">
                    {profile !== null ? profile.displayName : 'Local session'}
                  </dd>
                </div>
                {profile !== null ? (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-[var(--text-muted)]">Email</dt>
                    <dd className="min-w-0 truncate font-medium text-[var(--text-secondary)]">
                      {profile.email}
                    </dd>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-[var(--text-muted)]">Cloud session</dt>
                  <dd className="font-medium text-[var(--text-primary)]">{statusText}</dd>
                </div>
              </dl>

              {error !== null ? (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
                >
                  <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p>{error}</p>
                    <button
                      type="button"
                      onClick={clearError}
                      className="mt-1 font-semibold underline"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void refreshSession();
                  }}
                  disabled={!isOnline}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Check Session
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void signOut();
                  }}
                  disabled={!isOnline || isSigningOut}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--status-rose-fg)] transition-colors hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:brightness-110"
                >
                  <LogOutIcon className="h-3.5 w-3.5" />
                  <span>{isSigningOut ? 'Signing out…' : 'Sign Out'}</span>
                </button>
              </div>
              {!isOnline ? (
                <p className="mt-2.5 text-xs text-[var(--status-amber-fg)]">
                  Connect to the internet to sign out safely so you are not locked out while
                  offline.
                </p>
              ) : null}
            </div>

            {/* Keyboard Shortcuts */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Keyboard Shortcuts
              </h2>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Desktop shortcuts ignore keystrokes while focused in form inputs.
              </p>
              <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
                {SHORTCUT_KEYS.map((key) => (
                  <li key={key} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span className="text-[var(--text-secondary)]">
                      {SHORTCUT_DESCRIPTIONS[key]}
                    </span>
                    <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2 py-0.5 font-sans text-xs font-semibold text-[var(--text-primary)]">
                      {key === 'Escape' ? 'Esc' : key.toUpperCase()}
                    </kbd>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Accounting Rules</h2>
            <label className="mt-3 flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                name="includeDirectRepaymentsInMonthlySavings"
                checked={includeDirectRepayments}
                onChange={(event) => {
                  const next = event.target.checked;
                  setAcctError(null);
                  void updateIncludeDirectRepaymentsInMonthlySavings(
                    getDefaultSyncOutbox(),
                    getAppDb(),
                    next,
                  ).catch((err: unknown) => {
                    setAcctError(
                      err instanceof Error ? err.message : 'Unable to save accounting preference.',
                    );
                  });
                }}
                className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[var(--accent)]"
              />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-[var(--text-primary)]">
                  Count direct loan repayments to Off-Budget Savings in This Month’s Savings
                </span>
                <span className="mt-1 block max-w-[65ch] text-xs leading-relaxed text-[var(--text-muted)]">
                  Off by default so Savings Rate reflects income you chose to save. When turned on,
                  receivable repayments deposited directly into Savings or Investment wallets also
                  count toward This Month’s Savings (never Total Income).
                </span>
              </span>
            </label>
            {acctError !== null ? (
              <p role="alert" className="mt-2.5 text-xs text-[var(--status-rose-fg)]">
                {acctError}
              </p>
            ) : null}
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Upcoming Modules &amp; Shortcuts
                </h2>
                <p className="mt-1.5 max-w-[65ch] text-sm text-[var(--text-secondary)]">
                  30-day Trash, local PIN lock, portable JSON/CSV backups, and Google Drive
                  snapshots plug into this tab across Phases 11–12.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    openReview();
                  }}
                  className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
                >
                  Open Review Ritual
                </button>
                {walletsLoaded && wallets.length === 0 && bootstrap.completed ? (
                  <button
                    type="button"
                    onClick={openOnboarding}
                    className="h-9 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                  >
                    Run Setup Wizard
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function HomeQuickLogView({
  onOpenCategories,
  onOpenGoals,
  onOpenRecurring,
  onOpenTuition,
  onOpenReminders,
}: {
  onOpenCategories: () => void;
  onOpenGoals: () => void;
  onOpenRecurring: () => void;
  onOpenTuition: () => void;
  onOpenReminders: () => void;
}) {
  const { data: wallets } = useWallets();
  const { data: categories } = useCategories();
  const { data: transactions } = useTransactions();
  const { data: splits } = useTransactionSplits();
  const { data: templates } = useQuickTemplates();
  const {
    actions: { openNewExpense },
  } = useQuickAdd();

  const tagSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const tx of transactions) {
      for (const tag of tx.tags) set.add(tag);
    }
    for (const sp of splits) {
      for (const tag of sp.tags) set.add(tag);
    }
    return [...set].sort();
  }, [transactions, splits]);

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">Home</h1>
          <p className="mt-1 max-w-[65ch] text-sm text-[var(--text-secondary)]">
            Quick daily logging, monthly goals, upcoming bills, and offline reminders. The full Home
            Dashboard bento arrives in Phase 9.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            openNewExpense();
          }}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
        >
          <PlusIcon className="h-4 w-4" />
          <span>New Expense</span>
        </button>
      </div>

      {/* Phase 8 Exported Dashboard-Ready Slots (mounted directly inside Phase 9 bento) */}
      <ReminderBannerContainer onOpenBackupSettings={onOpenReminders} />
      <ReviewRitualCard />
      <GoalAlertCard onManageGoals={onOpenGoals} />

      {/* Minimal Phase 6 Quick Daily Logging card (Phase 9 mounts these directly in the bento) */}
      <div className="space-y-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Quick Daily Logging</h2>
          <span className="text-xs text-[var(--text-muted)]">
            Press{' '}
            <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-panel)] px-1 py-0.5 font-sans text-[11px] font-medium text-[var(--text-primary)]">
              N
            </kbd>{' '}
            for New Expense ·{' '}
            <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-panel)] px-1 py-0.5 font-sans text-[11px] font-medium text-[var(--text-primary)]">
              /
            </kbd>{' '}
            to search
          </span>
        </div>

        <PinnedSubCategoryTiles
          categories={categories}
          wallets={wallets}
          transactions={transactions}
          splits={splits}
          onManageCategories={onOpenCategories}
        />

        <div className="border-t border-[var(--border-subtle)] pt-4">
          <QuickTemplatesStrip
            templates={templates}
            wallets={wallets}
            categories={categories}
            tagSuggestions={tagSuggestions}
          />
        </div>
      </div>

      <UpcomingBillsTuitionStrip
        onManageRecurring={onOpenRecurring}
        onOpenTuition={onOpenTuition}
      />
    </section>
  );
}

export function RouteContent({
  routeId,
  settingsSection,
  focusRuleId = null,
  walletsTab = 'overview',
  focusStudentId = null,
  focusContactId = null,
  focusDebtEntryId = null,
  searchFocusSignal = 0,
  onNavigate,
}: {
  routeId: AppRouteId;
  settingsSection: SettingsSection;
  focusRuleId?: string | null;
  walletsTab?: WalletsSubTab;
  focusStudentId?: string | null;
  focusContactId?: string | null;
  focusDebtEntryId?: string | null;
  searchFocusSignal?: number;
  onNavigate: (routeId: AppRouteId, searchOverride?: Record<string, string | null>) => void;
}) {
  switch (routeId) {
    case 'home':
      return (
        <HomeQuickLogView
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
            onNavigate('wallets', { tab: 'tuition' });
          }}
          onOpenReminders={() => {
            onNavigate('settings', { section: 'reminders', rule: null });
          }}
        />
      );
    case 'history':
      return <HistoryView searchFocusSignal={searchFocusSignal} />;
    case 'analytics':
      return (
        <StubRoutePanel
          title="Analytics"
          description="Offline monthly charts, neutralization indicators, and micro-leakage insights."
          milestoneNote="Chart.js visualizations, donut drill-downs, Essential vs. Want splits, and 6M/1Y savings curves arrive in Phase 10."
        />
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
            onNavigate('settings', { section: 'categories' });
          }}
          onOpenSettings={() => {
            onNavigate('settings');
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

import { useMemo, useState, type KeyboardEvent } from 'react';
import {
  DEFAULT_CURRENCY_SYMBOL,
  DEFAULT_GROUPING_MODE,
  DEFAULT_HIDE_WHOLE_DECIMALS,
  DEFAULT_TIMEZONE,
} from '../../../shared/constants';
import { useAuth } from '../../auth/auth-context';
import { formatShortDateTime } from '../../components/date-format';
import {
  AlertCircleIcon,
  BellIcon,
  BookmarkIcon,
  DatabaseIcon,
  EyeIcon,
  EyeOffIcon,
  FolderIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  RefreshIcon,
  RepeatIcon,
  ShieldIcon,
  SunIcon,
  TargetIcon,
  TrashIcon,
} from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import {
  useCategories,
  useQuickTemplates,
  useTransactions,
  useWallets,
} from '../../hooks/useFinPulseData';
import { usePreferences } from '../../preferences/preferences-context';
import { usePrivacyMask } from '../../privacy/privacy-context';
import {
  formatShortcutKeycap,
  SHORTCUT_DESCRIPTIONS,
  SHORTCUT_KEYS,
} from '../../shortcuts/shortcuts-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useSync, useSyncBootstrap } from '../../sync/sync-context';
import { useTheme } from '../../theme/theme-context';
import { BackupsView } from '../backup/BackupsView';
import { CategoriesView } from '../categories/CategoriesView';
import { DriveBackupPanel } from '../drive/DriveBackupPanel';
import { GoalsView } from '../goals/GoalsView';
import { updateIncludeDirectRepaymentsInMonthlySavings } from '../income/income-service';
import { useOnboarding } from '../onboarding/onboarding-context';
import { RecurringView } from '../recurring/RecurringView';
import { RemindersSettingsView } from '../reminders/RemindersSettingsView';
import { useReviewRitual } from '../review/review-context';
import { updateShowAllTimeSavingsOnHome } from '../savings/savings-service';
import { PinSettingsCard } from '../security/PinSettingsCard';
import { TemplatesManagerDrawer } from '../transactions/TemplatesManagerDrawer';
import { upsertAppPreferences } from '../transactions/transaction-service';
import { TrashView } from '../trash/TrashView';
import { COMMON_TIMEZONES, updateDisplayPreferences } from './preferences-settings-service';

export type SettingsSection =
  'general' | 'categories' | 'recurring' | 'goals' | 'reminders' | 'security' | 'trash' | 'backups';

const PRIVACY_PREVIEW_PAISA = 1250000; // ৳12,500 sample strictly for masking verification
const FORMAT_PREVIEW_WHOLE_PAISA = 12500000; // ৳125,000 vs ৳1,25,000
const FORMAT_PREVIEW_FRAC_PAISA = 1250050; // ৳12,500.50

const GROUPING_OPTIONS = [
  { id: 'western' as const, label: 'Western (125,000)' },
  { id: 'lakh_crore' as const, label: 'Lakh / Crore (1,25,000)' },
];

const THEME_OPTIONS = [
  { id: 'system' as const, label: 'System', Icon: MonitorIcon },
  { id: 'light' as const, label: 'Light', Icon: SunIcon },
  { id: 'dark' as const, label: 'Dark', Icon: MoonIcon },
];

function nextRovingIndex(
  event: KeyboardEvent<HTMLButtonElement>,
  current: number,
  length: number,
): number | null {
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    return (current + 1) % length;
  }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    return (current - 1 + length) % length;
  }
  if (event.key === 'Home') {
    return 0;
  }
  if (event.key === 'End') {
    return length - 1;
  }
  return null;
}

function CurrencyAndRegionCard() {
  const { preferences } = usePreferences();
  const initialSymbol = preferences?.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;
  const initialGrouping = preferences?.groupingMode ?? DEFAULT_GROUPING_MODE;
  const initialHideDecimals = preferences?.hideWholeDecimals ?? DEFAULT_HIDE_WHOLE_DECIMALS;
  const initialTimezone = preferences?.timezone ?? DEFAULT_TIMEZONE;

  const [symbolDraft, setSymbolDraft] = useState(initialSymbol);
  const [timezoneDraft, setTimezoneDraft] = useState(initialTimezone);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const saveDisplay = (patch: Parameters<typeof updateDisplayPreferences>[2], msg: string) => {
    setError(null);
    setNotice(null);
    setSaving(true);
    void updateDisplayPreferences(getDefaultSyncOutbox(), getAppDb(), patch)
      .then(() => {
        setNotice(msg);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to save display preference.');
      })
      .finally(() => {
        setSaving(false);
      });
  };

  return (
    <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
      <div>
        <h2 className="text-base font-semibold text-[var(--text-primary)]">
          Currency, Grouping &amp; Timezone
        </h2>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Synced across devices. Month boundaries use your configured timezone.
        </p>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          saveDisplay(
            { currencySymbol: symbolDraft, timezone: timezoneDraft },
            'Currency & timezone saved.',
          );
        }}
        className="space-y-4"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="settings-currency-symbol"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Currency Symbol
            </label>
            <input
              id="settings-currency-symbol"
              name="currencySymbol"
              type="text"
              autoComplete="off"
              maxLength={8}
              value={symbolDraft}
              onChange={(event) => {
                setSymbolDraft(event.target.value);
                setError(null);
              }}
              placeholder="৳"
              className="mt-1 h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3 text-sm text-[var(--text-primary)]"
            />
          </div>

          <div>
            <label
              htmlFor="settings-timezone"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Timezone (IANA)
            </label>
            <input
              id="settings-timezone"
              name="timezone"
              type="text"
              list="finpulse-common-timezones"
              autoComplete="off"
              spellCheck={false}
              value={timezoneDraft}
              onChange={(event) => {
                setTimezoneDraft(event.target.value);
                setError(null);
              }}
              placeholder="Asia/Dhaka"
              className="mt-1 h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3 text-sm text-[var(--text-primary)]"
            />
            <datalist id="finpulse-common-timezones">
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz} />
              ))}
            </datalist>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save Symbol & Timezone'}
          </button>
        </div>
      </form>

      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
        <p className="text-xs font-semibold text-[var(--text-secondary)]">Digit Grouping</p>
        <div role="radiogroup" aria-label="Digit grouping mode" className="grid grid-cols-2 gap-2">
          {GROUPING_OPTIONS.map(({ id, label }, idx) => {
            const selected = initialGrouping === id;
            return (
              <button
                key={id}
                id={`settings-grouping-${id}`}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={selected ? 0 : -1}
                disabled={saving}
                onClick={() => {
                  saveDisplay({ groupingMode: id }, `Grouping set to ${label}.`);
                }}
                onKeyDown={(event) => {
                  const next = nextRovingIndex(event, idx, GROUPING_OPTIONS.length);
                  const opt = next !== null ? GROUPING_OPTIONS[next] : undefined;
                  if (opt !== undefined) {
                    event.preventDefault();
                    saveDisplay({ groupingMode: opt.id }, `Grouping set to ${opt.label}.`);
                    document.getElementById(`settings-grouping-${opt.id}`)?.focus();
                  }
                }}
                className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  selected
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <label className="flex cursor-pointer items-start gap-3 border-t border-[var(--border-subtle)] pt-4">
        <input
          type="checkbox"
          name="hideWholeDecimals"
          checked={initialHideDecimals}
          disabled={saving}
          onChange={(event) => {
            saveDisplay(
              { hideWholeDecimals: event.target.checked },
              event.target.checked ? 'Hiding .00 on whole amounts.' : 'Showing .00 on all amounts.',
            );
          }}
          className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[var(--accent)]"
        />
        <span className="min-w-0">
          <span className="block text-sm font-medium text-[var(--text-primary)]">
            Hide .00 on whole Taka amounts
          </span>
          <span className="mt-0.5 block text-xs text-[var(--text-muted)]">
            Fractional paisa amounts always show 2 decimals.
          </span>
        </span>
      </label>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3.5 py-2.5 text-xs">
        <span className="text-[var(--text-secondary)]">Live preview</span>
        <span className="flex items-center gap-3 font-semibold text-[var(--text-primary)] tabular-nums">
          <MoneyAmount paisa={FORMAT_PREVIEW_WHOLE_PAISA} />
          <MoneyAmount paisa={FORMAT_PREVIEW_FRAC_PAISA} />
        </span>
      </div>

      {error !== null ? (
        <p role="alert" aria-live="polite" className="text-xs text-[var(--status-rose-fg)]">
          {error}
        </p>
      ) : null}
      {notice !== null ? (
        <p role="status" aria-live="polite" className="text-xs text-[var(--status-emerald-fg)]">
          {notice}
        </p>
      ) : null}
    </div>
  );
}

const SETTINGS_TABS: ReadonlyArray<{ id: SettingsSection; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'categories', label: 'Categories' },
  { id: 'recurring', label: 'Recurring' },
  { id: 'goals', label: 'Goals' },
  { id: 'reminders', label: 'Reminders' },
  { id: 'security', label: 'Security' },
  { id: 'trash', label: 'Trash' },
  { id: 'backups', label: 'Backups' },
];

export function SettingsView({
  section,
  focusRuleId,
  onRequestReAuth,
  onSelectSection,
}: {
  section: SettingsSection;
  focusRuleId: string | null;
  onRequestReAuth?: () => void;
  onSelectSection: (section: SettingsSection) => void;
}) {
  const {
    state: { status, profile, isOnline, isSigningOut, error },
    actions: { signOut, clearError, refreshSession },
  } = useAuth();
  const {
    snapshot: syncSnap,
    actions: { syncNow },
  } = useSync();
  const {
    state: { preference, resolved },
    actions: { setPreference },
  } = useTheme();
  const {
    state: { isMasked },
    actions: { toggle: togglePrivacyMask },
  } = usePrivacyMask();
  const { data: wallets, isLoaded: walletsLoaded } = useWallets();
  const { data: categories } = useCategories();
  const { data: templates } = useQuickTemplates();
  const { data: transactions } = useTransactions();
  const { preferences } = usePreferences();
  const bootstrap = useSyncBootstrap();
  const { openOnboarding } = useOnboarding();
  const {
    actions: { openReview },
  } = useReviewRitual();

  const [acctError, setAcctError] = useState<string | null>(null);
  const [homeSavingsError, setHomeSavingsError] = useState<string | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);

  const includeDirectRepayments = preferences?.includeDirectRepaymentsInMonthlySavings ?? false;
  const showAllTimeSavingsOnHome = preferences?.showAllTimeSavingsOnHome ?? false;

  const tagSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const tx of transactions) {
      for (const tag of tx.tags) {
        set.add(tag);
      }
    }
    for (const tpl of templates) {
      for (const tag of tpl.tags) {
        set.add(tag);
      }
    }
    return [...set].sort();
  }, [transactions, templates]);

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
      <div className="space-y-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            More &amp; Settings
          </h1>
          <p className="mt-1 max-w-[65ch] text-sm text-[var(--text-secondary)]">
            Manage profile, currency formatting, reminders, categories, security, Recycle Bin, and
            portable backups.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Settings sections"
          className="inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-1"
        >
          {SETTINGS_TABS.map((tab, idx) => {
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                id={`settings-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`settings-panel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => {
                  onSelectSection(tab.id);
                }}
                onKeyDown={(event) => {
                  const next = nextRovingIndex(event, idx, SETTINGS_TABS.length);
                  const nextTab = next !== null ? SETTINGS_TABS[next] : undefined;
                  if (nextTab !== undefined) {
                    event.preventDefault();
                    onSelectSection(nextTab.id);
                    document.getElementById(`settings-tab-${nextTab.id}`)?.focus();
                  }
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

      <div
        id={`settings-panel-${section}`}
        role="tabpanel"
        aria-labelledby={`settings-tab-${section}`}
        className="space-y-6"
      >
        {section === 'categories' ? (
          <CategoriesView />
        ) : section === 'recurring' ? (
          <RecurringView focusRuleId={focusRuleId} />
        ) : section === 'goals' ? (
          <GoalsView />
        ) : section === 'reminders' ? (
          <RemindersSettingsView />
        ) : section === 'security' ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-[var(--text-primary)]">
                    Privacy Mask
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                    Replaces monetary figures with <span className="font-mono">****</span> across
                    cards, charts, tooltips, and browser tab title. Press{' '}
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

            <PinSettingsCard />
          </div>
        ) : section === 'trash' ? (
          <TrashView />
        ) : section === 'backups' ? (
          <BackupsView driveSlot={<DriveBackupPanel />} />
        ) : (
          <>
            <div className="grid gap-4 lg:grid-cols-2">
              {/* Profile, Sync & Re-auth */}
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
                <div className="flex items-center gap-2">
                  <ShieldIcon className="h-4 w-4 text-[var(--accent)]" />
                  <h2 className="text-base font-semibold text-[var(--text-primary)]">
                    Profile, Sync &amp; Offline Access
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
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-[var(--text-muted)]">Sync status</dt>
                    <dd className="font-medium text-[var(--text-primary)] tabular-nums">
                      {syncSnap.isSyncing
                        ? 'Syncing…'
                        : `${String(syncSnap.pendingCount)} pending · ${formatShortDateTime(syncSnap.lastSyncedAt, 'Not synced yet')}`}
                    </dd>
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
                  {status === 'session_expired' && onRequestReAuth !== undefined ? (
                    <button
                      type="button"
                      onClick={onRequestReAuth}
                      disabled={!isOnline}
                      className="h-9 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Sign In Again
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      void syncNow();
                    }}
                    disabled={!isOnline || syncSnap.isSyncing}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <RefreshIcon
                      className={`h-3.5 w-3.5 ${syncSnap.isSyncing ? 'animate-spin' : ''}`}
                    />
                    <span>{syncSnap.isSyncing ? 'Syncing…' : 'Sync Now'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void refreshSession();
                    }}
                    disabled={!isOnline}
                    className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Check Session
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void signOut();
                    }}
                    disabled={!isOnline || isSigningOut}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3.5 text-xs font-semibold text-[var(--status-rose-fg)] transition-colors hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:brightness-110"
                  >
                    <LogOutIcon className="h-3.5 w-3.5" />
                    <span>{isSigningOut ? 'Signing out…' : 'Sign Out'}</span>
                  </button>
                </div>
                {!isOnline ? (
                  <p className="mt-2.5 text-xs text-[var(--status-amber-fg)]">
                    Connect to the internet to sync or sign out safely so you are not locked out
                    offline.
                  </p>
                ) : null}
              </div>

              {/* Currency, Grouping, Decimals & Timezone */}
              <CurrencyAndRegionCard
                key={`${preferences?.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL}:${preferences?.timezone ?? DEFAULT_TIMEZONE}`}
              />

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
                  {THEME_OPTIONS.map(({ id, label, Icon }, idx) => {
                    const selected = preference === id;
                    const applyTheme = (themeId: typeof id) => {
                      setPreference(themeId);
                      if (preferences !== null) {
                        void upsertAppPreferences(getDefaultSyncOutbox(), getAppDb(), {
                          theme: themeId,
                        }).catch(() => {
                          // Local theme mirror already updated.
                        });
                      }
                    };
                    return (
                      <button
                        key={id}
                        id={`settings-theme-${id}`}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => {
                          applyTheme(id);
                        }}
                        onKeyDown={(event) => {
                          const next = nextRovingIndex(event, idx, THEME_OPTIONS.length);
                          const opt = next !== null ? THEME_OPTIONS[next] : undefined;
                          if (opt !== undefined) {
                            event.preventDefault();
                            applyTheme(opt.id);
                            document.getElementById(`settings-theme-${opt.id}`)?.focus();
                          }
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
                        {formatShortcutKeycap(key)}
                      </kbd>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Accounting Rules */}
            <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Accounting Rules
              </h2>
              <label className="flex cursor-pointer items-start gap-3">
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
                        err instanceof Error
                          ? err.message
                          : 'Unable to save accounting preference.',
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
                    Off by default so Savings Rate reflects income you chose to save. When turned
                    on, receivable repayments deposited directly into Savings or Investment wallets
                    also count toward This Month’s Savings (never Total Income).
                  </span>
                </span>
              </label>
              {acctError !== null ? (
                <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
                  {acctError}
                </p>
              ) : null}

              <div className="border-t border-[var(--border-subtle)] pt-4">
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    name="showAllTimeSavingsOnHome"
                    checked={showAllTimeSavingsOnHome}
                    onChange={(event) => {
                      const next = event.target.checked;
                      setHomeSavingsError(null);
                      void updateShowAllTimeSavingsOnHome(
                        getDefaultSyncOutbox(),
                        getAppDb(),
                        next,
                      ).catch((err: unknown) => {
                        setHomeSavingsError(
                          err instanceof Error
                            ? err.message
                            : 'Unable to save Home Dashboard preference.',
                        );
                      });
                    }}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[var(--accent)]"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-[var(--text-primary)]">
                      Show All-Time Total Savings &amp; Wealth on Home Dashboard
                    </span>
                    <span className="mt-1 block max-w-[65ch] text-xs leading-relaxed text-[var(--text-muted)]">
                      Displays your cumulative Total Wealth and Liquid Savings inside the Home
                      Savings card alongside This Month’s Savings.
                    </span>
                  </span>
                </label>
                {homeSavingsError !== null ? (
                  <p role="alert" className="mt-2 text-xs text-[var(--status-rose-fg)]">
                    {homeSavingsError}
                  </p>
                ) : null}
              </div>
            </div>

            {/* Consolidated Management Shortcuts */}
            <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Management &amp; Safety Tools
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      openReview();
                    }}
                    className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  >
                    Open Review Ritual
                  </button>
                  {walletsLoaded && wallets.length === 0 && bootstrap.completed ? (
                    <button
                      type="button"
                      onClick={openOnboarding}
                      className="h-8 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                    >
                      Run Setup Wizard
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {(
                  [
                    {
                      label: 'Categories',
                      Icon: FolderIcon,
                      onClick: () => {
                        onSelectSection('categories');
                      },
                    },
                    {
                      label: 'Quick Templates',
                      Icon: BookmarkIcon,
                      onClick: () => {
                        setTemplatesOpen(true);
                      },
                    },
                    {
                      label: 'Recurring Bills',
                      Icon: RepeatIcon,
                      onClick: () => {
                        onSelectSection('recurring');
                      },
                    },
                    {
                      label: 'Monthly Goals',
                      Icon: TargetIcon,
                      onClick: () => {
                        onSelectSection('goals');
                      },
                    },
                    {
                      label: 'Reminders',
                      Icon: BellIcon,
                      onClick: () => {
                        onSelectSection('reminders');
                      },
                    },
                    {
                      label: 'Security & PIN',
                      Icon: ShieldIcon,
                      onClick: () => {
                        onSelectSection('security');
                      },
                    },
                    {
                      label: 'Recycle Bin (Trash)',
                      Icon: TrashIcon,
                      onClick: () => {
                        onSelectSection('trash');
                      },
                    },
                    {
                      label: 'Backups & Export',
                      Icon: DatabaseIcon,
                      onClick: () => {
                        onSelectSection('backups');
                      },
                    },
                  ] as const
                ).map(({ label, Icon, onClick }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={onClick}
                    className="flex h-11 items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3.5 text-left text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
                  >
                    <Icon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                    <span className="truncate">{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <TemplatesManagerDrawer
              open={templatesOpen}
              templates={templates}
              wallets={wallets}
              categories={categories}
              tagSuggestions={tagSuggestions}
              onClose={() => {
                setTemplatesOpen(false);
              }}
            />
          </>
        )}
      </div>
    </section>
  );
}

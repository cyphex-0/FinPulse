import { useAuth } from '../auth/auth-context';
import {
  AlertCircleIcon,
  EyeIcon,
  EyeOffIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  ShieldIcon,
  SunIcon,
} from '../components/Icons';
import { MoneyAmount } from '../components/MoneyAmount';
import { useMonth } from '../month/month-context';
import { usePrivacyMask } from '../privacy/privacy-context';
import { SHORTCUT_DESCRIPTIONS, SHORTCUT_KEYS } from '../shortcuts/shortcuts-context';
import { useTheme } from '../theme/theme-context';
import type { AppRouteId } from './route-config';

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

function SettingsView() {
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
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
          More &amp; Settings
        </h1>
        <p className="mt-1 max-w-[65ch] text-sm text-[var(--text-secondary)]">
          Manage appearance, privacy masking, keyboard shortcuts, and session status on this device.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Appearance */}
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Appearance</h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Active theme:{' '}
            <span className="font-medium capitalize text-[var(--text-secondary)]">{resolved}</span>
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
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Privacy Mask</h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                Replaces monetary figures with <span className="font-mono">****</span> across the
                app and browser tab title. Press{' '}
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
                <button type="button" onClick={clearError} className="mt-1 font-semibold underline">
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
              Connect to the internet to sign out safely so you are not locked out while offline.
            </p>
          ) : null}
        </div>

        {/* Keyboard Shortcuts */}
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Keyboard Shortcuts</h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Desktop shortcuts ignore keystrokes while focused in form inputs.
          </p>
          <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
            {SHORTCUT_KEYS.map((key) => (
              <li key={key} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="text-[var(--text-secondary)]">{SHORTCUT_DESCRIPTIONS[key]}</span>
                <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2 py-0.5 font-sans text-xs font-semibold text-[var(--text-primary)]">
                  {key === 'Escape' ? 'Esc' : key.toUpperCase()}
                </kbd>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">Upcoming Modules</h2>
        <p className="mt-1.5 max-w-[65ch] text-sm text-[var(--text-secondary)]">
          Categories, recurring rules, reminders, 30-day Trash, local PIN lock, portable JSON/CSV
          backups, and Google Drive snapshots plug into this tab across Phases 5–12.
        </p>
      </div>
    </section>
  );
}

export function RouteContent({ routeId }: { routeId: AppRouteId }) {
  switch (routeId) {
    case 'home':
      return (
        <StubRoutePanel
          title="Home"
          description="Your monthly command center for spendable balance, quick logging, and upcoming bills."
          milestoneNote="The offline-resilient shell, Month Switcher, Privacy Mask, and keyboard shortcuts are active. Live On-Budget balance, Quick-Add tiles, and Monthly Pulse bento cards arrive in Phases 5–9."
        />
      );
    case 'history':
      return (
        <StubRoutePanel
          title="History"
          description="Date-grouped offline ledger with instant search, multi-facet filters, and CSV export."
          milestoneNote="Full transaction timeline, inline edits, split receipt rows, 5-second Undo Toast, and filtered CSV export arrive in Phase 6."
        />
      );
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
        <StubRoutePanel
          title="Wallets"
          description="On-Budget spendable wallets, Off-Budget savings & investments, tuition, and debts."
          milestoneNote="Multi-wallet management, transfers, and onboarding arrive in Phase 5; Tuition & Receivables/Payables in Phase 7; Sinking Funds & Runway in Phase 9."
        />
      );
    case 'settings':
      return <SettingsView />;
  }
}

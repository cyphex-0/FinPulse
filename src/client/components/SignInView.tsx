import { useAuth } from '../auth/auth-context';
import { useTheme } from '../theme/theme-context';
import { GoogleSignInButton } from './GoogleSignInButton';
import { AlertCircleIcon, BrandMark, MonitorIcon, MoonIcon, ShieldIcon, SunIcon } from './Icons';

export function SignInView() {
  const {
    state: { isSubmitting, error, isOnline },
    actions: { signInWithGoogleIdToken, continueOffline, clearError },
    meta: { hasCachedSession },
  } = useAuth();
  const {
    state: { preference },
    actions: { setPreference },
  } = useTheme();

  return (
    <div className="flex min-h-screen flex-col bg-[var(--surface-canvas)] text-[var(--text-primary)]">
      <div className="flex items-center justify-end px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 sm:px-6">
        <div
          role="group"
          aria-label="Theme preference"
          className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-0.5"
        >
          {(
            [
              { id: 'system', label: 'System theme', Icon: MonitorIcon },
              { id: 'light', label: 'Light theme', Icon: SunIcon },
              { id: 'dark', label: 'Dark theme', Icon: MoonIcon },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = preference === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setPreference(id);
                }}
                aria-label={label}
                aria-pressed={active}
                title={label}
                className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="h-4 w-4" />
              </button>
            );
          })}
        </div>
      </div>

      <main className="flex flex-1 items-center justify-center px-4 pb-12 sm:px-6">
        <div className="w-full max-w-sm rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-6 sm:p-7">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]">
              <BrandMark className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h1
                translate="no"
                className="text-xl font-semibold tracking-tight text-[var(--text-primary)]"
              >
                FinPulse
              </h1>
              <p className="text-xs text-[var(--text-muted)]">
                Private offline-first finance tracker
              </p>
            </div>
          </div>

          <p className="mt-5 text-sm leading-relaxed text-[var(--text-secondary)]">
            Sign in with your authorized Google account to access your private workspace and sync
            across devices.
          </p>

          {error !== null ? (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--status-rose-fg)]"
            >
              <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1 space-y-1">
                <p>{error}</p>
                <button
                  type="button"
                  onClick={clearError}
                  className="font-semibold underline hover:opacity-80"
                >
                  Dismiss
                </button>
              </div>
            </div>
          ) : null}

          <div className="mt-5">
            <GoogleSignInButton
              disabled={isSubmitting || !isOnline}
              onCredential={(idToken) => {
                void signInWithGoogleIdToken(idToken);
              }}
            />
          </div>

          {isSubmitting ? (
            <p
              role="status"
              aria-live="polite"
              className="mt-3 text-center text-xs text-[var(--text-muted)]"
            >
              Verifying account…
            </p>
          ) : null}

          {hasCachedSession ? (
            <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
              <button
                type="button"
                onClick={continueOffline}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
              >
                Continue Offline
              </button>
              <p className="mt-2 text-center text-xs text-[var(--text-muted)]">
                Your local workspace stays available while offline.
              </p>
            </div>
          ) : null}

          <div className="mt-5 flex items-center gap-2 border-t border-[var(--border-subtle)] pt-4 text-xs text-[var(--text-muted)]">
            <ShieldIcon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <span>Access is restricted to the single allowlisted owner account.</span>
          </div>
        </div>
      </main>
    </div>
  );
}

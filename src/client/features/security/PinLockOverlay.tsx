import { useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '../../auth/auth-context';
import { GoogleSignInButton } from '../../components/GoogleSignInButton';
import { AlertCircleIcon, BrandMark, LockIcon, ShieldIcon } from '../../components/Icons';
import { usePinLock } from './pin-context';
import { validatePinFormat } from './pin-service';

export interface PinLockOverlayViewProps {
  isOnline: boolean;
  cooldownRemainingSeconds: number;
  error: string | null;
  busy: boolean;
  recoveryOpen: boolean;
  recoveryError: string | null;
  onUnlock: (pin: string) => void;
  onToggleRecovery: (open: boolean) => void;
  onGoogleCredential: (idToken: string) => void;
}

/**
 * Pure presentational opaque lock screen (safe for SSR privacy tests).
 * Exposes zero financial figures, zero account details, and zero wallet data.
 */
export function PinLockOverlayView({
  isOnline,
  cooldownRemainingSeconds,
  error,
  busy,
  recoveryOpen,
  recoveryError,
  onUnlock,
  onToggleRecovery,
  onGoogleCredential,
}: PinLockOverlayViewProps) {
  const [pinDraft, setPinDraft] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const inputId = useId();
  const titleId = useId();
  const noteId = useId();
  const pinInputRef = useRef<HTMLInputElement | null>(null);
  const backBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    prevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      prevFocusRef.current?.focus({ preventScroll: true });
      prevFocusRef.current = null;
    };
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (recoveryOpen) {
        backBtnRef.current?.focus({ preventScroll: true });
      } else {
        pinInputRef.current?.focus({ preventScroll: true });
      }
    });
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [recoveryOpen]);

  const effectiveError = localError ?? error;
  const inCooldown = cooldownRemainingSeconds > 0;

  const handleSubmit = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (busy || inCooldown) {
      return;
    }
    const valid = validatePinFormat(pinDraft);
    if (!valid.ok) {
      setLocalError(valid.error);
      return;
    }
    setLocalError(null);
    const submitted = pinDraft;
    setPinDraft('');
    onUnlock(submitted);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fp-overlay-scroll fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-[var(--surface-canvas)] px-4 py-8"
    >
      <div className="w-full max-w-sm rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-6 shadow-sm">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]">
            {recoveryOpen ? <ShieldIcon className="h-6 w-6" /> : <LockIcon className="h-6 w-6" />}
          </div>
          <div className="mt-3 flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
            <BrandMark className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span translate="no">FinPulse</span>
          </div>
          <h1
            id={titleId}
            className="mt-1 text-xl font-semibold tracking-tight text-[var(--text-primary)]"
          >
            {recoveryOpen ? 'Recover Forgotten PIN' : 'Workspace Locked'}
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
            {recoveryOpen
              ? 'Verify your authorized Google account online to clear your local PIN. Your synced and unsynced data will stay untouched.'
              : 'Enter your 4–6 digit local PIN to continue.'}
          </p>
        </div>

        {!recoveryOpen ? (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor={inputId}
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                PIN (4–6 digits)
              </label>
              <input
                ref={pinInputRef}
                id={inputId}
                name="pin"
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                spellCheck={false}
                maxLength={6}
                disabled={busy || inCooldown}
                value={pinDraft}
                onChange={(event) => {
                  const digitsOnly = event.target.value.replace(/\D/g, '').slice(0, 6);
                  setPinDraft(digitsOnly);
                  setLocalError(null);
                }}
                aria-describedby={noteId}
                placeholder="••••"
                className="mt-1.5 h-11 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3 text-center text-lg font-semibold tracking-[0.35em] text-[var(--text-primary)] tabular-nums disabled:opacity-50"
              />
            </div>

            {effectiveError !== null ? (
              <p
                role="alert"
                aria-live="polite"
                className="flex items-start gap-2 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
              >
                <AlertCircleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{effectiveError}</span>
              </p>
            ) : null}

            {inCooldown ? (
              <p
                role="status"
                aria-live="polite"
                className="text-center text-xs font-medium text-[var(--status-amber-fg)] tabular-nums"
              >
                Cooldown active: wait {String(cooldownRemainingSeconds)}s before retrying.
              </p>
            ) : null}

            <button
              type="submit"
              disabled={busy || inCooldown}
              className="flex h-10 w-full items-center justify-center rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? 'Unlocking…' : 'Unlock'}
            </button>

            <div className="flex flex-col items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setLocalError(null);
                  onToggleRecovery(true);
                }}
                className="text-xs font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
              >
                Forgot PIN? Recover with Google
              </button>
              <p
                id={noteId}
                className="text-center text-[11px] leading-relaxed text-[var(--text-muted)]"
              >
                Casual privacy lock only — does not encrypt your local IndexedDB database.
              </p>
            </div>
          </form>
        ) : (
          <div className="mt-5 space-y-4">
            {!isOnline ? (
              <div
                role="status"
                aria-live="polite"
                className="rounded-lg border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-3.5 py-3 text-xs leading-relaxed text-[var(--status-amber-fg)]"
              >
                You are offline. Connect to the internet to verify your Google account and clear
                your local PIN. No local or unsynced data will be wiped.
              </div>
            ) : (
              <GoogleSignInButton disabled={busy} onCredential={onGoogleCredential} />
            )}

            {recoveryError !== null ? (
              <p
                role="alert"
                aria-live="polite"
                className="rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
              >
                {recoveryError}
              </p>
            ) : null}

            <button
              ref={backBtnRef}
              type="button"
              disabled={busy}
              onClick={() => {
                onToggleRecovery(false);
              }}
              className="flex h-9 w-full items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
            >
              Back to PIN Unlock
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function PinLockOverlay() {
  const {
    state: { locked, cooldownUntilMs },
    actions: { unlock, recoverWithGoogle, setRecoveryActive },
  } = usePinLock();
  const {
    state: { isOnline },
  } = useAuth();

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!locked || cooldownUntilMs === null || cooldownUntilMs <= Date.now()) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [locked, cooldownUntilMs]);

  useEffect(() => {
    setRecoveryActive(recoveryOpen);
    return () => {
      setRecoveryActive(false);
    };
  }, [recoveryOpen, setRecoveryActive]);

  if (!locked) {
    return null;
  }

  const cooldownRemainingSeconds =
    cooldownUntilMs !== null && cooldownUntilMs > nowMs
      ? Math.ceil((cooldownUntilMs - nowMs) / 1000)
      : 0;

  return (
    <PinLockOverlayView
      isOnline={isOnline}
      cooldownRemainingSeconds={cooldownRemainingSeconds}
      error={error}
      busy={busy}
      recoveryOpen={recoveryOpen}
      recoveryError={recoveryError}
      onUnlock={(pin) => {
        setBusy(true);
        setError(null);
        void unlock(pin)
          .then((res) => {
            if (!res.ok) {
              setNowMs(Date.now());
              setError(res.error ?? 'Incorrect PIN.');
            } else {
              setRecoveryOpen(false);
              setRecoveryError(null);
            }
          })
          .finally(() => {
            setBusy(false);
          });
      }}
      onToggleRecovery={(open) => {
        setRecoveryError(null);
        setRecoveryOpen(open);
      }}
      onGoogleCredential={(idToken) => {
        setBusy(true);
        setRecoveryError(null);
        void recoverWithGoogle(idToken)
          .then((res) => {
            if (!res.ok) {
              setRecoveryError(res.message);
            } else {
              setRecoveryOpen(false);
              setError(null);
            }
          })
          .finally(() => {
            setBusy(false);
          });
      }}
    />
  );
}

import { useState, type KeyboardEvent } from 'react';
import { useAuth } from '../../auth/auth-context';
import { GoogleSignInButton } from '../../components/GoogleSignInButton';
import { AlertTriangleIcon, LockIcon, UnlockIcon } from '../../components/Icons';
import { usePinLock } from './pin-context';
import {
  formatPinTimeoutLabel,
  PIN_TIMEOUT_OPTIONS,
  validatePinFormat,
  type PinTimeoutMinutes,
} from './pin-service';

type PinFormMode = 'none' | 'enable' | 'change' | 'disable' | 'recover';

function sanitizeDigits(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 6);
}

function PinDigitInput({
  id,
  name,
  label,
  value,
  onChange,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-[var(--text-secondary)]">
        {label}
      </label>
      <input
        id={id}
        name={name}
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        spellCheck={false}
        maxLength={6}
        value={value}
        onChange={(event) => {
          onChange(sanitizeDigits(event.target.value));
        }}
        placeholder="••••"
        className="mt-1 h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3 text-sm tracking-[0.25em] text-[var(--text-primary)] tabular-nums"
      />
    </div>
  );
}

export function PinSettingsCard() {
  const {
    state: { enabled, timeoutMinutes },
    actions: {
      setupPin,
      changePin,
      disablePinWithCheck,
      setTimeoutMinutes,
      lockNow,
      recoverWithGoogle,
    },
  } = usePinLock();
  const {
    state: { isOnline },
  } = useAuth();

  const [mode, setMode] = useState<PinFormMode>('none');
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const resetInputs = () => {
    setCurrentPin('');
    setNewPin('');
    setConfirmPin('');
    setError(null);
  };

  const selectTimeout = (minutes: PinTimeoutMinutes) => {
    setNotice(null);
    void setTimeoutMinutes(minutes).then(() => {
      setNotice(`Auto-lock set to ${formatPinTimeoutLabel(minutes)}.`);
    });
  };

  const handleTimeoutKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIdx: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIdx = (index + 1) % PIN_TIMEOUT_OPTIONS.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIdx = (index - 1 + PIN_TIMEOUT_OPTIONS.length) % PIN_TIMEOUT_OPTIONS.length;
    }
    if (nextIdx === null) {
      return;
    }
    event.preventDefault();
    const nextMinutes = PIN_TIMEOUT_OPTIONS[nextIdx];
    if (nextMinutes !== undefined) {
      selectTimeout(nextMinutes);
      document.getElementById(`pin-timeout-${String(nextMinutes)}`)?.focus();
    }
  };

  const handleEnableSubmit = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    const check = validatePinFormat(newPin);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    if (newPin !== confirmPin) {
      setError('PIN entries do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const pinCopy = newPin;
    resetInputs();
    void setupPin(pinCopy, timeoutMinutes)
      .then(() => {
        setMode('none');
        setNotice('Local PIN lock enabled for this device.');
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to save PIN.');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const handleChangeSubmit = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    if (!validatePinFormat(currentPin).ok) {
      setError('Enter your current 4–6 digit PIN.');
      return;
    }
    const checkNew = validatePinFormat(newPin);
    if (!checkNew.ok) {
      setError(checkNew.error);
      return;
    }
    if (newPin !== confirmPin) {
      setError('New PIN entries do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const cur = currentPin;
    const next = newPin;
    resetInputs();
    void changePin(cur, next)
      .then((res) => {
        if (!res.ok) {
          setError(res.error ?? 'Current PIN is incorrect.');
          return;
        }
        setMode('none');
        setNotice('Local PIN updated.');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const handleDisableSubmit = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    if (!validatePinFormat(currentPin).ok) {
      setError('Enter your current 4–6 digit PIN to disable.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const cur = currentPin;
    resetInputs();
    void disablePinWithCheck(cur)
      .then((res) => {
        if (!res.ok) {
          setError(res.error ?? 'Current PIN is incorrect.');
          return;
        }
        setMode('none');
        setNotice('Local PIN lock disabled.');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]">
            {enabled ? <LockIcon className="h-4 w-4" /> : <UnlockIcon className="h-4 w-4" />}
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Local PIN Lock</h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {enabled
                ? `Active on this device only (auto-locks: ${formatPinTimeoutLabel(timeoutMinutes)}).`
                : 'Off — optional 4–6 digit screen lock stored strictly on this device.'}
            </p>
          </div>
        </div>

        {enabled && mode === 'none' ? (
          <button
            type="button"
            onClick={lockNow}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            <LockIcon className="h-3.5 w-3.5" />
            <span>Lock Now</span>
          </button>
        ) : null}
      </div>

      <div className="flex items-start gap-2.5 rounded-lg border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--status-amber-fg)]">
        <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          Casual screen-privacy lock only — it hides FinPulse when someone borrows your unlocked
          device. It does <strong>not</strong> encrypt your local IndexedDB database on disk. PIN
          hashes are never synced or exported in backups.
        </p>
      </div>

      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
        <p className="text-xs font-semibold text-[var(--text-secondary)]">Auto-Lock Timeout</p>
        <div
          role="radiogroup"
          aria-label="PIN auto-lock timeout"
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {PIN_TIMEOUT_OPTIONS.map((minutes: PinTimeoutMinutes, idx) => {
            const selected = timeoutMinutes === minutes;
            return (
              <button
                key={minutes}
                id={`pin-timeout-${String(minutes)}`}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => {
                  selectTimeout(minutes);
                }}
                onKeyDown={(event) => {
                  handleTimeoutKeyDown(event, idx);
                }}
                className={`h-9 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                  selected
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {formatPinTimeoutLabel(minutes)}
              </button>
            );
          })}
        </div>
      </div>

      {notice !== null ? (
        <p role="status" aria-live="polite" className="text-xs text-[var(--status-emerald-fg)]">
          {notice}
        </p>
      ) : null}
      {error !== null ? (
        <p role="alert" aria-live="polite" className="text-xs text-[var(--status-rose-fg)]">
          {error}
        </p>
      ) : null}

      {mode === 'none' ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-4">
          {!enabled ? (
            <button
              type="button"
              onClick={() => {
                resetInputs();
                setNotice(null);
                setMode('enable');
              }}
              className="h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
            >
              Enable PIN Lock
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  resetInputs();
                  setNotice(null);
                  setMode('change');
                }}
                className="h-9 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                Change PIN
              </button>
              <button
                type="button"
                onClick={() => {
                  resetInputs();
                  setNotice(null);
                  setMode('disable');
                }}
                className="h-9 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3.5 text-xs font-semibold text-[var(--status-rose-fg)] hover:brightness-95 dark:hover:brightness-110"
              >
                Disable PIN Lock
              </button>
              <button
                type="button"
                onClick={() => {
                  resetInputs();
                  setNotice(null);
                  setMode('recover');
                }}
                className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                Forgot PIN?
              </button>
            </>
          )}
        </div>
      ) : null}

      {mode === 'enable' ? (
        <form
          onSubmit={handleEnableSubmit}
          className="space-y-3 border-t border-[var(--border-subtle)] pt-4"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <PinDigitInput
              id="pin-new"
              name="newPin"
              label="New PIN (4–6 digits)"
              value={newPin}
              onChange={(next) => {
                setNewPin(next);
                setError(null);
              }}
            />
            <PinDigitInput
              id="pin-confirm"
              name="confirmPin"
              label="Confirm PIN"
              value={confirmPin}
              onChange={(next) => {
                setConfirmPin(next);
                setError(null);
              }}
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {busy ? 'Saving…' : 'Save PIN'}
            </button>
            <button
              type="button"
              onClick={() => {
                resetInputs();
                setMode('none');
              }}
              className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {mode === 'change' ? (
        <form
          onSubmit={handleChangeSubmit}
          className="space-y-3 border-t border-[var(--border-subtle)] pt-4"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <PinDigitInput
              id="pin-change-current"
              name="currentPin"
              label="Current PIN"
              value={currentPin}
              onChange={(next) => {
                setCurrentPin(next);
                setError(null);
              }}
            />
            <PinDigitInput
              id="pin-change-new"
              name="newPin"
              label="New PIN"
              value={newPin}
              onChange={(next) => {
                setNewPin(next);
                setError(null);
              }}
            />
            <PinDigitInput
              id="pin-change-confirm"
              name="confirmNewPin"
              label="Confirm New PIN"
              value={confirmPin}
              onChange={(next) => {
                setConfirmPin(next);
                setError(null);
              }}
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {busy ? 'Updating…' : 'Update PIN'}
            </button>
            <button
              type="button"
              onClick={() => {
                resetInputs();
                setMode('none');
              }}
              className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {mode === 'disable' ? (
        <form
          onSubmit={handleDisableSubmit}
          className="space-y-3 border-t border-[var(--border-subtle)] pt-4"
        >
          <div className="max-w-xs">
            <PinDigitInput
              id="pin-disable-current"
              name="currentPin"
              label="Enter current PIN to disable lock"
              value={currentPin}
              onChange={(next) => {
                setCurrentPin(next);
                setError(null);
              }}
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 dark:bg-rose-500 dark:text-slate-950 dark:hover:bg-rose-400"
            >
              {busy ? 'Disabling…' : 'Disable PIN Lock'}
            </button>
            <button
              type="button"
              onClick={() => {
                resetInputs();
                setMode('none');
              }}
              className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {mode === 'recover' ? (
        <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
            Verify your authorized Google account online to clear your forgotten PIN without wiping
            any synced or unsynced local data.
          </p>
          {!isOnline ? (
            <p
              role="status"
              className="rounded-lg border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-3 py-2 text-xs text-[var(--status-amber-fg)]"
            >
              You are offline. Reconnect to verify with Google and clear your PIN.
            </p>
          ) : (
            <GoogleSignInButton
              disabled={busy}
              onCredential={(idToken) => {
                setBusy(true);
                setError(null);
                void recoverWithGoogle(idToken)
                  .then((res) => {
                    if (!res.ok) {
                      setError(res.message);
                      return;
                    }
                    setMode('none');
                    setNotice('PIN cleared after Google verification. Local data is untouched.');
                  })
                  .finally(() => {
                    setBusy(false);
                  });
              }}
            />
          )}
          <button
            type="button"
            onClick={() => {
              resetInputs();
              setMode('none');
            }}
            className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            Cancel
          </button>
        </div>
      ) : null}
    </div>
  );
}

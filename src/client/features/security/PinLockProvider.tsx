import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../../auth/auth-context';
import { BrandMark } from '../../components/Icons';
import { popHardShortcutBlock, pushHardShortcutBlock } from '../../components/overlay-stack';
import { getAppDb } from '../../storage/local-state';
import { PinLockContext, type PinLockContextValue, type PinUnlockResult } from './pin-context';
import { recoverPinWithGoogleReauth, type PinRecoveryResult } from './pin-recovery';
import {
  disablePin,
  enableOrChangePin,
  PIN_MAX_FAILED_ATTEMPTS,
  PIN_PBKDF2_ITERATIONS,
  readPinConfig,
  recordBackgroundTimestamp,
  recordPinFailedAttempt,
  resetPinFailedAttempts,
  shouldAutoLockOnResume,
  updatePinTimeout,
  verifyPinAgainstHash,
  type LocalPinConfig,
  type PinTimeoutMinutes,
} from './pin-service';

const SHORTCUT_BLOCK_ID = 'finpulse-pin-lock';

export function PinLockProvider({ children }: { children: ReactNode }) {
  const {
    state: { isOnline },
    actions: { signInWithGoogleIdToken },
  } = useAuth();

  const [loading, setLoading] = useState(true);
  const [config, setConfig] = useState<LocalPinConfig>({
    enabled: false,
    timeoutMinutes: 1,
    saltHex: null,
    hashHex: null,
    iterations: PIN_PBKDF2_ITERATIONS,
    failedAttempts: 0,
    cooldownUntilMs: null,
    lastBackgroundedAtMs: null,
  });
  const [locked, setLocked] = useState(false);

  const configRef = useRef(config);
  const lockedRef = useRef(locked);
  const recoveryActiveRef = useRef(false);
  const hiddenAtMsRef = useRef<number | null>(null);

  useEffect(() => {
    configRef.current = config;
    lockedRef.current = locked;
  }, [config, locked]);

  // Initial cold-boot read from device-local Dexie `localState`.
  useEffect(() => {
    let active = true;
    void readPinConfig(getAppDb())
      .then((loaded) => {
        if (!active) {
          return;
        }
        setConfig(loaded);
        setLocked(loaded.enabled);
        setLoading(false);
      })
      .catch(() => {
        if (!active) {
          return;
        }
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Hard-block EVERY global shortcut (N, I, T, /, P, Esc) while loading or locked.
  useEffect(() => {
    if (loading || locked) {
      pushHardShortcutBlock(SHORTCUT_BLOCK_ID);
    } else {
      popHardShortcutBlock(SHORTCUT_BLOCK_ID);
    }
    return () => {
      popHardShortcutBlock(SHORTCUT_BLOCK_ID);
    };
  }, [loading, locked]);

  // Auto-lock on background -> foreground resume via `visibilitychange` and `pagehide`.
  useEffect(() => {
    const markBackgrounded = () => {
      if (!configRef.current.enabled) {
        return;
      }
      const nowMs = Date.now();
      hiddenAtMsRef.current = nowMs;
      void recordBackgroundTimestamp(getAppDb(), nowMs).catch(() => {
        // Non-fatal: in-memory timestamp still protects same-tab resume.
      });
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        markBackgrounded();
        return;
      }
      if (!configRef.current.enabled || lockedRef.current || recoveryActiveRef.current) {
        return;
      }
      const bgAt = hiddenAtMsRef.current ?? configRef.current.lastBackgroundedAtMs;
      if (shouldAutoLockOnResume(configRef.current, bgAt, Date.now())) {
        setLocked(true);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', markBackgrounded);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', markBackgrounded);
    };
  }, []);

  const verifyCurrentPin = useCallback(async (pin: string): Promise<PinUnlockResult> => {
    const current = configRef.current;
    if (!current.enabled || current.saltHex === null || current.hashHex === null) {
      return { ok: true };
    }
    const nowMs = Date.now();
    if (current.cooldownUntilMs !== null && nowMs < current.cooldownUntilMs) {
      const waitSec = Math.ceil((current.cooldownUntilMs - nowMs) / 1000);
      return {
        ok: false,
        error: `Too many incorrect attempts. Try again in ${String(waitSec)}s or recover with Google.`,
      };
    }

    const valid = await verifyPinAgainstHash(pin, {
      saltHex: current.saltHex,
      hashHex: current.hashHex,
      iterations: current.iterations,
    });

    if (valid) {
      await resetPinFailedAttempts(getAppDb());
      setConfig((prev) => ({ ...prev, failedAttempts: 0, cooldownUntilMs: null }));
      return { ok: true };
    }

    const next = await recordPinFailedAttempt(getAppDb(), nowMs);
    setConfig((prev) => ({
      ...prev,
      failedAttempts: next.failedAttempts,
      cooldownUntilMs: next.cooldownUntilMs,
    }));
    if (next.cooldownUntilMs !== null) {
      return {
        ok: false,
        error: 'Incorrect PIN. Wait 30 seconds before retrying, or recover with Google Sign-In.',
      };
    }
    const remaining = Math.max(0, PIN_MAX_FAILED_ATTEMPTS - next.failedAttempts);
    return {
      ok: false,
      error: `Incorrect PIN. ${String(remaining)} attempt${remaining === 1 ? '' : 's'} left before a brief cooldown.`,
    };
  }, []);

  const unlock = useCallback(
    async (pin: string): Promise<PinUnlockResult> => {
      const res = await verifyCurrentPin(pin);
      if (res.ok) {
        hiddenAtMsRef.current = null;
        setLocked(false);
      }
      return res;
    },
    [verifyCurrentPin],
  );

  const lockNow = useCallback(() => {
    if (configRef.current.enabled) {
      setLocked(true);
    }
  }, []);

  const setupPin = useCallback(async (pin: string, timeoutMinutes: PinTimeoutMinutes) => {
    const nextConfig = await enableOrChangePin(getAppDb(), pin, timeoutMinutes);
    setConfig(nextConfig);
    setLocked(false);
  }, []);

  const changePin = useCallback(
    async (currentPin: string, nextPin: string): Promise<PinUnlockResult> => {
      const check = await verifyCurrentPin(currentPin);
      if (!check.ok) {
        return check;
      }
      const nextConfig = await enableOrChangePin(
        getAppDb(),
        nextPin,
        configRef.current.timeoutMinutes,
      );
      setConfig(nextConfig);
      return { ok: true };
    },
    [verifyCurrentPin],
  );

  const disablePinWithCheck = useCallback(
    async (currentPin: string): Promise<PinUnlockResult> => {
      const check = await verifyCurrentPin(currentPin);
      if (!check.ok) {
        return check;
      }
      await disablePin(getAppDb());
      setConfig((prev) => ({
        ...prev,
        enabled: false,
        saltHex: null,
        hashHex: null,
        failedAttempts: 0,
        cooldownUntilMs: null,
        lastBackgroundedAtMs: null,
      }));
      setLocked(false);
      return { ok: true };
    },
    [verifyCurrentPin],
  );

  const setTimeoutMinutes = useCallback(async (minutes: PinTimeoutMinutes) => {
    await updatePinTimeout(getAppDb(), minutes);
    setConfig((prev) => ({ ...prev, timeoutMinutes: minutes }));
  }, []);

  const setRecoveryActive = useCallback((active: boolean) => {
    recoveryActiveRef.current = active;
  }, []);

  const recoverWithGoogle = useCallback(
    async (idToken: string): Promise<PinRecoveryResult> => {
      const res = await recoverPinWithGoogleReauth({
        db: getAppDb(),
        isOnline,
        idToken,
        verifyCredential: async (token) => {
          const authRes = await signInWithGoogleIdToken(token);
          if (authRes.ok) {
            return { ok: true };
          }
          return { ok: false, error: authRes.error ?? 'Google verification failed.' };
        },
      });
      if (res.ok) {
        recoveryActiveRef.current = false;
        hiddenAtMsRef.current = null;
        setConfig((prev) => ({
          ...prev,
          enabled: false,
          saltHex: null,
          hashHex: null,
          failedAttempts: 0,
          cooldownUntilMs: null,
          lastBackgroundedAtMs: null,
        }));
        setLocked(false);
      }
      return res;
    },
    [isOnline, signInWithGoogleIdToken],
  );

  const value = useMemo<PinLockContextValue>(
    () => ({
      state: {
        loading,
        enabled: config.enabled,
        locked,
        timeoutMinutes: config.timeoutMinutes,
        failedAttempts: config.failedAttempts,
        cooldownUntilMs: config.cooldownUntilMs,
      },
      actions: {
        unlock,
        lockNow,
        setupPin,
        changePin,
        disablePinWithCheck,
        setTimeoutMinutes,
        setRecoveryActive,
        recoverWithGoogle,
      },
    }),
    [
      loading,
      config.enabled,
      config.timeoutMinutes,
      config.failedAttempts,
      config.cooldownUntilMs,
      locked,
      unlock,
      lockNow,
      setupPin,
      changePin,
      disablePinWithCheck,
      setTimeoutMinutes,
      setRecoveryActive,
      recoverWithGoogle,
    ],
  );

  // Neutral opaque boot screen prevents flashing financial figures OR the PIN pad
  // before `localState` resolves whether PIN Lock is enabled.
  if (loading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[var(--surface-canvas)] text-[var(--text-primary)]"
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]">
          <BrandMark className="h-6 w-6" />
        </div>
        <p className="text-sm text-[var(--text-muted)]">Checking workspace…</p>
      </div>
    );
  }

  return <PinLockContext value={value}>{children}</PinLockContext>;
}

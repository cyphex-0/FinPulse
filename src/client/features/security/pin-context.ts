import { createContext, use } from 'react';
import type { PinRecoveryResult } from './pin-recovery';
import type { PinTimeoutMinutes } from './pin-service';

export interface PinLockState {
  loading: boolean;
  enabled: boolean;
  locked: boolean;
  timeoutMinutes: PinTimeoutMinutes;
  failedAttempts: number;
  cooldownUntilMs: number | null;
}

export interface PinUnlockResult {
  ok: boolean;
  error?: string;
}

export interface PinLockActions {
  unlock: (pin: string) => Promise<PinUnlockResult>;
  lockNow: () => void;
  setupPin: (pin: string, timeoutMinutes: PinTimeoutMinutes) => Promise<void>;
  changePin: (currentPin: string, nextPin: string) => Promise<PinUnlockResult>;
  disablePinWithCheck: (currentPin: string) => Promise<PinUnlockResult>;
  setTimeoutMinutes: (minutes: PinTimeoutMinutes) => Promise<void>;
  setRecoveryActive: (active: boolean) => void;
  recoverWithGoogle: (idToken: string) => Promise<PinRecoveryResult>;
}

export interface PinLockContextValue {
  state: PinLockState;
  actions: PinLockActions;
}

export const PinLockContext = createContext<PinLockContextValue | null>(null);

export function usePinLock(): PinLockContextValue {
  const ctx = use(PinLockContext);
  if (ctx === null) {
    throw new Error('usePinLock must be used within PinLockProvider.');
  }
  return ctx;
}

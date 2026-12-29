import { createContext, use } from 'react';
import type { CachedUserProfile } from '../../shared/schema';

export type AuthStatus =
  'bootstrapping' | 'signed_out' | 'authenticated' | 'session_expired' | 'offline_local';

export interface AuthActionResult {
  ok: boolean;
  error?: string;
}

export interface AuthContextValue {
  state: {
    status: AuthStatus;
    profile: CachedUserProfile | null;
    isOnline: boolean;
    isSubmitting: boolean;
    isSigningOut: boolean;
    error: string | null;
  };
  actions: {
    signInWithGoogleIdToken: (idToken: string) => Promise<AuthActionResult>;
    signOut: () => Promise<AuthActionResult>;
    refreshSession: () => Promise<void>;
    clearError: () => void;
    continueOffline: () => void;
    markSessionExpired: () => void;
  };
  meta: {
    hasCachedSession: boolean;
    canAccessLocalApp: boolean;
  };
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = use(AuthContext);
  if (ctx === null) {
    throw new Error('useAuth must be used within AuthProvider.');
  }
  return ctx;
}

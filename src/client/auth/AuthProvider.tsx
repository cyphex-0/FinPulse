import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { authSessionResponseSchema } from '../../shared/auth';
import { cachedUserProfileSchema, type CachedUserProfile } from '../../shared/schema';
import {
  LOCAL_STATE_KEYS,
  deleteLocalState,
  readLocalState,
  writeLocalState,
} from '../storage/local-state';
import {
  AuthContext,
  type AuthActionResult,
  type AuthContextValue,
  type AuthStatus,
} from './auth-context';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('bootstrapping');
  const [profile, setProfile] = useState<CachedUserProfile | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forcedOfflineBypass, setForcedOfflineBypass] = useState(false);
  const profileRef = useRef<CachedUserProfile | null>(null);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  const checkServerSession = useCallback(async (cached: CachedUserProfile | null) => {
    if (!navigator.onLine) {
      setStatus(cached !== null ? 'offline_local' : 'signed_out');
      return;
    }

    try {
      const response = await fetch('/api/auth/session', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!response.ok) {
        setStatus(cached !== null ? 'offline_local' : 'signed_out');
        return;
      }
      const raw: unknown = await response.json();
      const parsed = authSessionResponseSchema.safeParse(raw);
      if (!parsed.success) {
        setStatus(cached !== null ? 'offline_local' : 'signed_out');
        return;
      }
      if (parsed.data.authenticated) {
        const nextProfile: CachedUserProfile = {
          email: parsed.data.user.email,
          displayName: parsed.data.user.displayName,
          pictureUrl: parsed.data.user.pictureUrl,
          signedInOnce: true,
        };
        setProfile(nextProfile);
        setStatus('authenticated');
        setError(null);
        await writeLocalState(LOCAL_STATE_KEYS.cachedProfile, nextProfile).catch(() => {
          // Non-fatal: active session remains valid in memory.
        });
      } else {
        setStatus(cached !== null ? 'session_expired' : 'signed_out');
      }
    } catch {
      // Network error while nominally online: keep local app unlocked if previously signed in.
      setStatus(cached !== null ? 'offline_local' : 'signed_out');
    }
  }, []);

  useEffect(() => {
    let active = true;
    void readLocalState(LOCAL_STATE_KEYS.cachedProfile, cachedUserProfileSchema).then((cached) => {
      if (!active) {
        return;
      }
      if (cached !== null) {
        setProfile(cached);
        setStatus('offline_local');
      }
      void checkServerSession(cached);
    });
    return () => {
      active = false;
    };
  }, [checkServerSession]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      void checkServerSession(profileRef.current);
    };
    const onOffline = () => {
      setIsOnline(false);
      setStatus((prev) => (profileRef.current !== null ? 'offline_local' : prev));
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [checkServerSession]);

  const signInWithGoogleIdToken = useCallback(
    async (idToken: string): Promise<AuthActionResult> => {
      if (!navigator.onLine) {
        const msg = 'You are offline. Connect to the internet to sign in with Google.';
        setError(msg);
        return { ok: false, error: msg };
      }

      setIsSubmitting(true);
      setError(null);
      try {
        const response = await fetch('/api/auth/google', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        });

        if (response.status === 403) {
          const msg =
            'Access denied. This Google account is not authorized for this private FinPulse instance.';
          setError(msg);
          return { ok: false, error: msg };
        }

        if (response.status === 401) {
          const msg =
            'Your Google credential could not be verified or has expired. Try signing in again.';
          setError(msg);
          return { ok: false, error: msg };
        }

        if (!response.ok) {
          const msg = 'Sign-in failed due to a server error. Verify configuration and try again.';
          setError(msg);
          return { ok: false, error: msg };
        }

        const raw: unknown = await response.json();
        const parsed = authSessionResponseSchema.safeParse(raw);
        if (!parsed.success || !parsed.data.authenticated) {
          const msg = 'Unexpected sign-in response from server. Try again.';
          setError(msg);
          return { ok: false, error: msg };
        }

        // Store strictly non-sensitive display identity locally; session JWT stays in HttpOnly cookie.
        const nextProfile: CachedUserProfile = {
          email: parsed.data.user.email,
          displayName: parsed.data.user.displayName,
          pictureUrl: parsed.data.user.pictureUrl,
          signedInOnce: true,
        };
        await writeLocalState(LOCAL_STATE_KEYS.cachedProfile, nextProfile);
        setProfile(nextProfile);
        setForcedOfflineBypass(false);
        setStatus('authenticated');
        setError(null);
        return { ok: true };
      } catch {
        const msg = 'Network error during sign-in. Check your connection and try again.';
        setError(msg);
        return { ok: false, error: msg };
      } finally {
        setIsSubmitting(false);
      }
    },
    [],
  );

  /**
   * Offline Sign-Out Guard:
   * Never clears `cachedProfile` while offline or if server logout fails, so the user
   * cannot accidentally lock themselves out of offline local reads/writes.
   */
  const signOut = useCallback(async (): Promise<AuthActionResult> => {
    if (!navigator.onLine) {
      const msg = 'Connect to the internet to sign out safely so you are not locked out offline.';
      setError(msg);
      return { ok: false, error: msg };
    }

    setIsSigningOut(true);
    setError(null);
    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!response.ok) {
        const msg = 'Could not clear your cloud session. Your offline access remains active.';
        setError(msg);
        return { ok: false, error: msg };
      }
      await deleteLocalState(LOCAL_STATE_KEYS.cachedProfile);
      setProfile(null);
      setForcedOfflineBypass(false);
      setStatus('signed_out');
      setError(null);
      return { ok: true };
    } catch {
      const msg = 'Could not reach the server to sign out. Your offline access remains active.';
      setError(msg);
      return { ok: false, error: msg };
    } finally {
      setIsSigningOut(false);
    }
  }, []);

  const refreshSession = useCallback(async () => {
    await checkServerSession(profileRef.current);
  }, [checkServerSession]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const continueOffline = useCallback(() => {
    if (profileRef.current !== null) {
      setForcedOfflineBypass(true);
      setError(null);
    }
  }, []);

  const markSessionExpired = useCallback(() => {
    if (profileRef.current !== null) {
      setStatus('session_expired');
    }
  }, []);

  const hasCachedSession = profile !== null && profile.signedInOnce;
  const canAccessLocalApp = hasCachedSession || status === 'authenticated' || forcedOfflineBypass;

  const value = useMemo<AuthContextValue>(
    () => ({
      state: {
        status,
        profile,
        isOnline,
        isSubmitting,
        isSigningOut,
        error,
      },
      actions: {
        signInWithGoogleIdToken,
        signOut,
        refreshSession,
        clearError,
        continueOffline,
        markSessionExpired,
      },
      meta: {
        hasCachedSession,
        canAccessLocalApp,
      },
    }),
    [
      status,
      profile,
      isOnline,
      isSubmitting,
      isSigningOut,
      error,
      signInWithGoogleIdToken,
      signOut,
      refreshSession,
      clearError,
      continueOffline,
      markSessionExpired,
      hasCachedSession,
      canAccessLocalApp,
    ],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

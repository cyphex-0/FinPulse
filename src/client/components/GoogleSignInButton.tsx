import { useEffect, useRef, useState } from 'react';
import {
  getConfiguredGoogleClientId,
  loadGoogleIdentityScript,
  type GsiLoadStatus,
} from '../auth/google-gsi';
import { useTheme } from '../theme/theme-context';

export interface GoogleSignInButtonProps {
  onCredential: (idToken: string) => void;
  disabled?: boolean;
}

export function GoogleSignInButton({ onCredential, disabled = false }: GoogleSignInButtonProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const callbackRef = useRef(onCredential);
  const {
    state: { resolved },
  } = useTheme();
  const [loadStatus, setLoadStatus] = useState<GsiLoadStatus | 'loading'>('loading');

  useEffect(() => {
    callbackRef.current = onCredential;
  });

  useEffect(() => {
    let active = true;
    void loadGoogleIdentityScript().then((status) => {
      if (!active) {
        return;
      }
      setLoadStatus(status);
      if (status !== 'ready') {
        return;
      }
      const gsi = window.google?.accounts?.id;
      const clientId = getConfiguredGoogleClientId();
      const target = containerRef.current;
      if (!gsi || !target || clientId.length === 0) {
        setLoadStatus('error');
        return;
      }
      target.replaceChildren();
      gsi.initialize({
        client_id: clientId,
        callback: (response) => {
          if (response.credential.length > 0) {
            callbackRef.current(response.credential);
          }
        },
        auto_select: false,
        cancel_on_tap_outside: true,
      });
      gsi.renderButton(target, {
        type: 'standard',
        theme: resolved === 'dark' ? 'filled_black' : 'outline',
        size: 'large',
        text: 'signin_with',
        shape: 'rectangular',
        width: 280,
      });
    });

    return () => {
      active = false;
    };
  }, [resolved]);

  return (
    <div className="space-y-3">
      <div
        ref={containerRef}
        inert={disabled}
        aria-disabled={disabled}
        className={
          loadStatus === 'ready'
            ? `flex min-h-[44px] items-center justify-center ${disabled ? 'pointer-events-none opacity-60' : ''}`
            : 'hidden'
        }
      />
      {loadStatus === 'loading' ? (
        <div
          role="status"
          aria-live="polite"
          className="flex h-11 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-sm text-[var(--text-muted)]"
        >
          Loading Google Sign-In…
        </div>
      ) : null}
      {loadStatus === 'unconfigured' ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 py-2.5 text-left text-xs leading-relaxed text-[var(--text-secondary)]"
        >
          Google Sign-In is not configured in this build. Set{' '}
          <code translate="no" className="font-mono text-[var(--text-primary)]">
            VITE_GOOGLE_CLIENT_ID
          </code>{' '}
          in your local{' '}
          <code translate="no" className="font-mono text-[var(--text-primary)]">
            .env.local
          </code>{' '}
          file and matching Worker secrets in{' '}
          <code translate="no" className="font-mono text-[var(--text-primary)]">
            .dev.vars
          </code>
          .
        </div>
      ) : null}
      {loadStatus === 'offline' ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-3.5 py-2.5 text-left text-xs leading-relaxed text-[var(--status-amber-fg)]"
        >
          You are offline. Reconnect to the internet to sign in with Google.
        </div>
      ) : null}
      {loadStatus === 'error' ? (
        <div
          role="alert"
          className="rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3.5 py-2.5 text-left text-xs leading-relaxed text-[var(--status-rose-fg)]"
        >
          Could not load Google Sign-In. Check your connection or content blocker and refresh.
        </div>
      ) : null}
    </div>
  );
}

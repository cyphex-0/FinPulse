const GSI_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

export interface GoogleCredentialResponse {
  credential: string;
}

interface GoogleAccountsId {
  initialize: (config: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      type?: 'standard' | 'icon';
      theme?: 'outline' | 'filled_blue' | 'filled_black';
      size?: 'large' | 'medium' | 'small';
      text?: 'signin_with' | 'continue_with';
      shape?: 'rectangular' | 'pill';
      width?: number;
    },
  ) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId;
      };
    };
  }
}

export type GsiLoadStatus = 'ready' | 'unconfigured' | 'offline' | 'error';

export function getConfiguredGoogleClientId(): string {
  const raw: unknown = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  return typeof raw === 'string' ? raw.trim() : '';
}

let pendingLoad: Promise<GsiLoadStatus> | null = null;

export function loadGoogleIdentityScript(): Promise<GsiLoadStatus> {
  if (getConfiguredGoogleClientId().length === 0) {
    return Promise.resolve('unconfigured');
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve('ready');
  }
  if (!navigator.onLine) {
    return Promise.resolve('offline');
  }
  if (pendingLoad !== null) {
    return pendingLoad;
  }

  pendingLoad = new Promise<GsiLoadStatus>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GSI_SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener(
        'load',
        () => {
          pendingLoad = null;
          resolve(window.google?.accounts?.id ? 'ready' : 'error');
        },
        { once: true },
      );
      existing.addEventListener(
        'error',
        () => {
          pendingLoad = null;
          resolve('error');
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GSI_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener(
      'load',
      () => {
        pendingLoad = null;
        resolve(window.google?.accounts?.id ? 'ready' : 'error');
      },
      { once: true },
    );
    script.addEventListener(
      'error',
      () => {
        pendingLoad = null;
        resolve('error');
      },
      { once: true },
    );
    document.head.appendChild(script);
  });

  return pendingLoad;
}

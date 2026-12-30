import type { BrowserContext } from '@playwright/test';

export interface MockGsiOptions {
  /** Credential string emitted when the user clicks the mocked Google Sign-In button. */
  credential?: string;
  /** When true, `oauth2.initCodeClient.requestCode()` simulates a blocked popup. */
  simulatePopupBlocked?: boolean;
  /** OAuth auth code emitted on popup grant. */
  oauthCode?: string;
}

/**
 * Intercepts strictly `https://accounts.google.com/gsi/**` at BrowserContext level so
 * PR CI never contacts live Google servers and zero inline scripts violate CSP.
 */
export async function installMockGoogleGsi(
  context: BrowserContext,
  options?: MockGsiOptions,
): Promise<void> {
  const credential = options?.credential ?? 'e2e-owner-id-token';
  const popupBlocked = options?.simulatePopupBlocked ?? false;
  const oauthCode = options?.oauthCode ?? 'e2e-drive-auth-code';

  const scriptBody = `
(() => {
  let idCallback = null;
  window.google = {
    accounts: {
      id: {
        initialize(config) {
          idCallback = config && typeof config.callback === 'function' ? config.callback : null;
        },
        renderButton(parent) {
          if (!parent) return;
          parent.textContent = '';
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = 'Sign in with Google';
          btn.setAttribute('data-testid', 'mock-google-signin');
          btn.addEventListener('click', () => {
            if (idCallback) {
              idCallback({ credential: ${JSON.stringify(credential)} });
            }
          });
          parent.appendChild(btn);
        }
      },
      oauth2: {
        initCodeClient(config) {
          return {
            requestCode() {
              if (${JSON.stringify(popupBlocked)}) {
                if (config && typeof config.error_callback === 'function') {
                  config.error_callback({ type: 'popup_failed_to_open' });
                }
                return;
              }
              if (config && typeof config.callback === 'function') {
                config.callback({ code: ${JSON.stringify(oauthCode)} });
              }
            }
          };
        }
      }
    }
  };
})();
`;

  await context.route(
    (url) => url.origin === 'https://accounts.google.com' && url.pathname.startsWith('/gsi/'),
    async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/gsi/client') {
        await route.fulfill({
          status: 200,
          contentType: 'application/javascript; charset=utf-8',
          body: scriptBody,
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'text/css; charset=utf-8', body: '' });
    },
  );
}

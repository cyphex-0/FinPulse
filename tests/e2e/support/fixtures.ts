import { test as base, expect, type Page } from '@playwright/test';
import { E2E_DEFAULT_ORIGIN, MockFinPulseApi } from './mock-api';
import { installMockGoogleGsi } from './mock-gsi';

export interface FinPulseFixtures {
  mockApi: MockFinPulseApi;
  cspViolations: string[];
  pageErrors: string[];
}

export const E2E_FIXED_NOW_ISO = '2026-12-30T08:00:00.000Z'; // 2026-12-30 14:00 Asia/Dhaka

/**
 * Attaches Node-side CSP violation & pageerror listeners that persist across
 * `page.reload()` and full navigations (unlike in-page window arrays).
 */
export async function attachPageSafetyListeners(
  page: Page,
): Promise<{ cspViolations: string[]; pageErrors: string[] }> {
  const cspViolations: string[] = [];
  const pageErrors: string[] = [];

  await page.exposeFunction('__fpReportCspViolation', (entry: string) => {
    cspViolations.push(entry);
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const reporter: unknown = Reflect.get(window, '__fpReportCspViolation');
      if (typeof reporter === 'function') {
        void (reporter as (msg: string) => Promise<void>)(
          `${event.violatedDirective}:${event.blockedURI}`,
        );
      }
    });
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  return { cspViolations, pageErrors };
}

export const test = base.extend<FinPulseFixtures>({
  // Scoped strictly to `<origin>/api/**` and `https://accounts.google.com/gsi/**`
  // so local static assets, `/sw.js`, and Workbox precaching run untouched.
  mockApi: async ({ context }, use) => {
    const api = new MockFinPulseApi({ origin: E2E_DEFAULT_ORIGIN });
    await api.attachToContext(context);
    await installMockGoogleGsi(context);
    await use(api);
  },

  cspViolations: [
    async ({ page }, use) => {
      const violations: string[] = [];
      await page.exposeFunction('__fpReportCspViolation', (entry: string) => {
        violations.push(entry);
      });
      await page.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (event) => {
          const reporter: unknown = Reflect.get(window, '__fpReportCspViolation');
          if (typeof reporter === 'function') {
            void (reporter as (msg: string) => Promise<void>)(
              `${event.violatedDirective}:${event.blockedURI}`,
            );
          }
        });
      });
      await use(violations);
      expect(violations, 'Zero CSP violations allowed').toEqual([]);
    },
    { auto: true },
  ],

  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (err) => {
        errors.push(err.message);
      });
      await use(errors);
      expect(errors, 'Zero uncaught page errors allowed').toEqual([]);
    },
    { auto: true },
  ],
});

export { base as multiContextTest, expect };

export async function signInOwner(page: Page): Promise<void> {
  await page.goto('/');
  const signInButton = page.getByTestId('mock-google-signin');
  await expect(signInButton).toBeVisible();
  await signInButton.click();
}

export async function waitForServiceWorkerControl(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(async () => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);
}

export async function navigateToRoute(
  page: Page,
  route: 'home' | 'history' | 'analytics' | 'wallets' | 'settings',
): Promise<void> {
  const desktopLabelMap = {
    home: 'Home',
    history: 'History',
    analytics: 'Analytics',
    wallets: 'Wallets',
    settings: 'More / Settings',
  } as const;
  const mobileLabelMap = {
    home: 'Home',
    history: 'History',
    analytics: 'Analytics',
    wallets: 'Wallets',
    settings: 'More',
  } as const;

  const viewport = page.viewportSize();
  const isMobile = viewport !== null && viewport.width < 768;
  const nav = isMobile
    ? page.getByRole('navigation', { name: 'Mobile navigation' })
    : page.getByRole('navigation', { name: 'Workspace sections' });

  await nav
    .getByRole('link', {
      name: isMobile ? mobileLabelMap[route] : desktopLabelMap[route],
      exact: true,
    })
    .click();
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    overflow.scrollWidth,
    `Horizontal overflow detected: scrollWidth=${String(overflow.scrollWidth)} > innerWidth=${String(overflow.innerWidth)}`,
  ).toBeLessThanOrEqual(overflow.innerWidth + 1);
}

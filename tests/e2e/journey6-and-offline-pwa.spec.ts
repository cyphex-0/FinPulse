import { E2E_DEFAULT_ORIGIN, MockFinPulseApi } from './support/mock-api';
import {
  attachPageSafetyListeners,
  expect,
  multiContextTest,
  navigateToRoute,
  signInOwner,
  test,
  waitForServiceWorkerControl,
} from './support/fixtures';
import { installMockGoogleGsi } from './support/mock-gsi';
import { buildDeterministicStarterRecords, makeTransactionRecord } from './support/seed-builders';

test.describe('Journey 6 Recovery, Offline SW Reload & vite:preloadError Guard', () => {
  multiContextTest(
    'Journey 6: Fresh clean browser context restores complete cloud history across exact page boundaries',
    async ({ browser }) => {
      const cloud = new MockFinPulseApi({
        origin: E2E_DEFAULT_ORIGIN,
        pullPageLimitOverride: 4, // 1 appPreferences + 27 categories = 28 (exact multiple of 4)
      });
      const { records, ids } = buildDeterministicStarterRecords({
        openingEffectiveDate: '2026-12-01',
        cashOpeningPaisa: 120000,
        bkashOpeningPaisa: 30000,
        savingsOpeningPaisa: 5000000,
      });
      records.push(
        makeTransactionRecord({
          id: 'tx-cloud-1',
          kind: 'expense',
          date: '2026-12-20',
          totalAmountPaisa: 25000,
          walletId: ids.cashWalletId,
          subCategoryId: ids.foodSubId,
          tags: ['restored'],
          note: 'Restored lunch',
        }),
      );
      cloud.seedRecords(records);

      const freshCtx = await browser.newContext();
      await cloud.attachToContext(freshCtx);
      await installMockGoogleGsi(freshCtx);

      try {
        const page = await freshCtx.newPage();
        const safety = await attachPageSafetyListeners(page);
        await signInOwner(page);

        // Skips Onboarding Wizard and displays exact restored balance (1200 + 300 - 250 = 1250)
        await expect(page.getByText('৳1,250').first()).toBeVisible();
        await expect(page.getByText('Step 1 of 4')).toBeHidden();

        await navigateToRoute(page, 'history');
        await expect(page.getByText('Restored lunch')).toBeVisible();

        expect(safety.cspViolations).toEqual([]);
        expect(safety.pageErrors).toEqual([]);
      } finally {
        await freshCtx.close();
      }
    },
  );

  test('Offline Service Worker reload serves Home and lazy Analytics chunks with zero network', async ({
    page,
    context,
    mockApi,
  }) => {
    const { records } = buildDeterministicStarterRecords({
      openingEffectiveDate: '2026-12-01',
      cashOpeningPaisa: 50000,
    });
    mockApi.seedRecords(records);

    await signInOwner(page);
    await expect(page.getByText('৳700').first()).toBeVisible();

    await waitForServiceWorkerControl(page);

    // Drop network completely and confirm reload of both / and lazy /analytics succeeds
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText('৳700').first()).toBeVisible();

    await navigateToRoute(page, 'analytics');
    await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();
  });

  test('vite:preloadError guard suppresses offline reload and rate-limits online reload to once per cooldown', async ({
    page,
    context,
    mockApi,
  }) => {
    const { records } = buildDeterministicStarterRecords();
    mockApi.seedRecords(records);
    await signInOwner(page);
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

    // Offline vite:preloadError must NOT trigger a reload or write cooldown marker
    await context.setOffline(true);
    const offlineCheck = await page.evaluate(() => {
      const ev = new Event('vite:preloadError', { cancelable: true });
      window.dispatchEvent(ev);
      return {
        prevented: ev.defaultPrevented,
        markerSet: window.sessionStorage.getItem('finpulse:preload-reload-at') !== null,
      };
    });
    expect(offlineCheck.prevented).toBe(true);
    expect(offlineCheck.markerSet).toBe(false);

    // First online vite:preloadError sets cooldown marker and reloads exactly once
    await context.setOffline(false);
    const [reloaded] = await Promise.all([
      page.waitForEvent('load'),
      page.evaluate(() => {
        window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }));
      }),
    ]);
    expect(reloaded.url()).toContain('127.0.0.1:4173');

    const cooldownMarkerBefore = await page.evaluate(() =>
      window.sessionStorage.getItem('finpulse:preload-reload-at'),
    );
    expect(cooldownMarkerBefore).not.toBeNull();

    // Second online vite:preloadError inside 60s cooldown must NOT trigger another reload
    let unexpectedSecondLoad = false;
    const onLoad = () => {
      unexpectedSecondLoad = true;
    };
    page.on('load', onLoad);
    try {
      const secondPrevented = await page.evaluate(() => {
        const ev = new Event('vite:preloadError', { cancelable: true });
        window.dispatchEvent(ev);
        return ev.defaultPrevented;
      });
      expect(secondPrevented).toBe(true);
      await page.waitForLoadState('networkidle');
      expect(unexpectedSecondLoad).toBe(false);
    } finally {
      page.off('load', onLoad);
    }
  });
});

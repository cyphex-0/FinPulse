import {
  E2E_FIXED_NOW_ISO,
  expect,
  expectNoHorizontalOverflow,
  navigateToRoute,
  signInOwner,
  test,
} from './support/fixtures';
import { buildDeterministicStarterRecords } from './support/seed-builders';

test.describe('Responsive Layout (Desktop 1440×900 & Mobile 390×844) & Light/Dark Themes', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date(E2E_FIXED_NOW_ISO));
  });

  test('Zero horizontal overflow across all 5 routes in both light and dark modes', async ({
    page,
    mockApi,
  }) => {
    const { records } = buildDeterministicStarterRecords({
      openingEffectiveDate: '2026-12-01',
      cashOpeningPaisa: 30000,
      bkashOpeningPaisa: 20000,
      savingsOpeningPaisa: 4700000,
    });
    mockApi.seedRecords(records);
    await signInOwner(page);

    const viewport = page.viewportSize();
    const isMobile = viewport !== null && viewport.width < 768;
    if (isMobile) {
      await expect(page.getByRole('navigation', { name: 'Mobile navigation' })).toBeVisible();
    } else {
      await expect(page.getByRole('navigation', { name: 'Workspace sections' })).toBeVisible();
    }

    for (const themeLabel of ['Light', 'Dark'] as const) {
      await navigateToRoute(page, 'settings');
      await page.getByRole('radio', { name: themeLabel, exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute(
        'data-theme',
        themeLabel === 'Dark' ? 'dark' : 'light',
      );

      for (const route of ['home', 'history', 'analytics', 'wallets', 'settings'] as const) {
        await navigateToRoute(page, route);
        await expectNoHorizontalOverflow(page);
      }
    }

    // Theme persists across reload
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });
});

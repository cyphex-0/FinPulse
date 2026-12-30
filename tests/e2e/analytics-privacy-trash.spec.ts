import { E2E_FIXED_NOW_ISO, expect, navigateToRoute, signInOwner, test } from './support/fixtures';
import { buildDeterministicStarterRecords, makeTransactionRecord } from './support/seed-builders';

test.describe('Analytics Drill-Down, Trash Restore, Privacy Mask & Keyboard Shortcuts', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date(E2E_FIXED_NOW_ISO));
  });

  test('Analytics Donut parent→sub drill-down, tap-to-drill rows, 6M/1Y, Micro-Leakage, and Privacy Mask (incl. charts)', async ({
    page,
    mockApi,
  }) => {
    const { records, ids } = buildDeterministicStarterRecords({
      openingEffectiveDate: '2026-12-01',
      cashOpeningPaisa: 200000,
    });
    records.push(
      makeTransactionRecord({
        id: 'tx-tea',
        kind: 'expense',
        date: '2026-12-10',
        occurredAt: '2026-12-10T08:00:00.000Z',
        totalAmountPaisa: 3000,
        walletId: ids.cashWalletId,
        subCategoryId: ids.foodSubId,
        necessity: 'want',
        tags: ['snack'],
        note: 'Street tea',
      }),
      makeTransactionRecord({
        id: 'tx-lunch',
        kind: 'expense',
        date: '2026-12-12',
        occurredAt: '2026-12-12T12:00:00.000Z',
        totalAmountPaisa: 45000,
        walletId: ids.cashWalletId,
        subCategoryId: ids.foodSubId,
        necessity: 'essential',
        note: 'Office lunch',
      }),
    );
    mockApi.seedRecords(records);

    await signInOwner(page);
    await navigateToRoute(page, 'analytics');
    await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();

    // 6M / 1Y toggle updates URL
    await page.getByRole('radio', { name: '1Y' }).click();
    expect(page.url()).toContain('window=12');

    // Donut parent -> sub-category drill-down + underlying rows in AnalyticsDrillDownPanel
    const slices = page.getByRole('list', { name: 'Category slices' });
    await slices.getByRole('button', { name: /General/ }).click();
    await expect(
      page.getByRole('navigation', { name: 'Category drill-down breadcrumb' }),
    ).toBeVisible();
    await slices.getByRole('button', { name: /Food/ }).click();
    await expect(page.getByText('Street tea', { exact: true })).toBeVisible();
    await expect(page.getByText('Office lunch', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'All Categories' }).click();

    // Waste detector displays Micro-Leakage want item (৳30)
    await expect(page.getByRole('heading', { name: 'Micro-Leakage' })).toBeVisible();
    await expect(page.getByText('৳30').first()).toBeVisible();

    // Toggle Privacy Mask via P shortcut and verify DOM + Chart.js canvas aria-label + reload persistence
    await page.keyboard.press('p');
    await expect(page.getByRole('button', { name: 'Show monetary amounts' })).toBeVisible();
    await expect(page.locator('main')).not.toContainText('৳');
    await expect(
      page.getByRole('img', { name: 'Category breakdown donut chart, amounts hidden' }),
    ).toBeVisible();

    await page.reload();
    await expect(page.getByRole('button', { name: 'Show monetary amounts' })).toBeVisible();
    await expect(page.locator('main')).not.toContainText('৳');
    await expect(
      page.getByRole('img', { name: 'Category breakdown donut chart, amounts hidden' }),
    ).toBeVisible();
  });

  test('Trash restore recovers soft-deleted transaction cleanly', async ({ page, mockApi }) => {
    const { records, ids } = buildDeterministicStarterRecords({
      openingEffectiveDate: '2026-12-01',
      cashOpeningPaisa: 50000,
    });
    records.push(
      makeTransactionRecord({
        id: 'tx-trash-me',
        kind: 'expense',
        date: '2026-12-18',
        totalAmountPaisa: 12000,
        walletId: ids.cashWalletId,
        subCategoryId: ids.transportSubId,
        note: 'Deleted ride',
        deletedAt: '2026-12-25T10:00:00.000Z',
      }),
    );
    mockApi.seedRecords(records);

    await signInOwner(page);
    await navigateToRoute(page, 'settings');
    await page.getByRole('tab', { name: 'Trash' }).click();
    await expect(page.getByText('Deleted ride')).toBeVisible();

    await page
      .getByRole('button', { name: /Restore/ })
      .first()
      .click();
    await expect(page.getByRole('status').filter({ hasText: /restored/i })).toBeVisible();

    await navigateToRoute(page, 'history');
    await expect(page.getByText('Deleted ride')).toBeVisible();
  });

  test('Keyboard shortcuts (N, I, T, /, P, Esc) work outside inputs and stay silent while typing', async ({
    page,
    mockApi,
  }) => {
    const viewport = page.viewportSize();
    test.skip(viewport !== null && viewport.width < 768, 'Desktop keyboard shortcut check');

    const { records } = buildDeterministicStarterRecords();
    mockApi.seedRecords(records);
    await signInOwner(page);
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

    await page.keyboard.press('n');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    await page.keyboard.press('i');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    await page.keyboard.press('t');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    // `/` focuses History search input; typing `n`/`p`/`t` inside must NOT open drawers or toggle mask
    await page.keyboard.press('/');
    const searchInput = page.getByLabel('Search transactions');
    await expect(searchInput).toBeFocused();
    await searchInput.fill('npt');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Hide monetary amounts' })).toBeVisible();
  });
});

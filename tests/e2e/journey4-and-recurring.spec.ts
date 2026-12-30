import { E2E_DEFAULT_ORIGIN, MockFinPulseApi } from './support/mock-api';
import {
  attachPageSafetyListeners,
  E2E_FIXED_NOW_ISO,
  expect,
  multiContextTest,
  navigateToRoute,
  signInOwner,
  test,
  waitForServiceWorkerControl,
} from './support/fixtures';
import { installMockGoogleGsi } from './support/mock-gsi';
import {
  buildDeterministicStarterRecords,
  makeEnvelope,
  makeTransactionRecord,
} from './support/seed-builders';

test.describe('Journey 4 Neutralization, Splits & Dual-Device Auto-Deduct Dedup', () => {
  test('Journey 4: Jan overspend Red Alert neutralized into Feb effective limit', async ({
    page,
    mockApi,
  }) => {
    await page.clock.setFixedTime(new Date('2027-02-01T08:00:00.000Z'));

    const { records, ids } = buildDeterministicStarterRecords({
      openingEffectiveDate: '2027-01-01',
      cashOpeningPaisa: 100000,
      bkashOpeningPaisa: 0,
      savingsOpeningPaisa: 0,
    });
    records.push(
      {
        table: 'monthlyGoals',
        record: {
          ...makeEnvelope('goal-2027-01'),
          monthKey: '2027-01',
          baseSpendingLimitPaisa: 50000,
          savingsTargetPaisa: null,
          neutralizationMode: 'none',
          manualPartialNeutralizePaisa: null,
          reviewCompletedAt: null,
        },
      },
      makeTransactionRecord({
        id: 'tx-jan-spend',
        kind: 'expense',
        date: '2027-01-15',
        totalAmountPaisa: 60000,
        walletId: ids.cashWalletId,
        subCategoryId: ids.foodSubId,
        note: 'Jan spend',
      }),
    );
    mockApi.seedRecords(records);

    await signInOwner(page);
    await navigateToRoute(page, 'settings');
    await page.getByRole('tab', { name: 'Goals' }).click();

    // First verify Jan 2027 surfaces Red Alert: Overspent by ৳100
    await page.getByRole('button', { name: 'Previous month' }).click();
    await expect(page.getByText(/Red Alert: Overspent by ৳100/)).toBeVisible();

    // Step forward to Feb 2027, set base limit ৳500 -> neutralize full deficit -> ৳400
    await page.getByRole('button', { name: 'Next month' }).click();
    await page.locator('#goals-base-limit').fill('500');
    await page.getByRole('button', { name: 'Save Monthly Goals' }).click();

    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible();
    await expect(modal.getByText('৳400')).toBeVisible();
    await modal.getByRole('button', { name: /Apply/ }).click();

    await expect(page.getByText('৳400').first()).toBeVisible();

    // Step back to Jan and confirm badge shows Neutralized in Feb 2027
    await page.getByRole('button', { name: 'Previous month' }).click();
    await expect(page.getByText(/Neutralized in Feb 2027/)).toBeVisible();
  });

  test('Split transaction blocks unbalanced save and commits atomic receipt when Remaining is ৳0', async ({
    page,
    mockApi,
  }) => {
    await page.clock.setFixedTime(new Date(E2E_FIXED_NOW_ISO));

    const { records } = buildDeterministicStarterRecords({
      openingEffectiveDate: '2026-12-01',
      cashOpeningPaisa: 200000,
    });
    mockApi.seedRecords(records);

    await signInOwner(page);
    await page.getByRole('button', { name: 'New Expense' }).click();

    const drawer = page.getByRole('dialog');
    await drawer.locator('input[name="amount"]').fill('800');
    await drawer.getByRole('button', { name: 'Split', exact: true }).click();

    const splitLine0 = drawer.locator('input[name="splitAmount-0"]');
    const splitLine1 = drawer.locator('input[name="splitAmount-1"]');
    await splitLine0.fill('500');
    await splitLine1.fill('200');
    await expect(drawer.getByText(/Remaining:\s*৳100/)).toBeVisible();
    await page.getByRole('button', { name: 'Save Expense' }).click();
    await expect(drawer).toBeVisible();

    await splitLine1.fill('300');
    await page.getByRole('button', { name: 'Save Expense' }).click();
    await expect(drawer).toBeHidden();

    // Home On-Budget Balance drops by ৳800 once (2000 + 200 - 800 = 1400)
    await expect(page.getByText('৳1,400').first()).toBeVisible();
    await expect.poll(() => mockApi.getRecords('transactionSplits').length).toBe(2);
  });

  multiContextTest(
    'Dual-device offline Auto-Deduct converges to exactly one transaction and occurrence',
    async ({ browser }) => {
      const sharedApi = new MockFinPulseApi({ origin: E2E_DEFAULT_ORIGIN });
      const { records, ids } = buildDeterministicStarterRecords({
        openingEffectiveDate: '2026-12-01',
        cashOpeningPaisa: 300000,
      });
      records.push({
        table: 'recurringRules',
        record: {
          ...makeEnvelope('rule-wifi-dedup'),
          title: 'Home Wi-Fi',
          amountPaisa: 100000,
          subCategoryId: ids.wifiSubId,
          defaultWalletId: ids.cashWalletId,
          frequency: 'monthly',
          dueDay: 5,
          anchorDate: '2026-12-05',
          mode: 'auto_deduct',
          isPaused: false,
          necessity: 'essential',
          tags: ['fixed'],
          note: null,
        },
      });
      sharedApi.seedRecords(records);

      const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await sharedApi.attachToContext(ctxA);
      await sharedApi.attachToContext(ctxB);
      await installMockGoogleGsi(ctxA);
      await installMockGoogleGsi(ctxB);

      try {
        const pageA = await ctxA.newPage();
        const pageB = await ctxB.newPage();
        const safetyA = await attachPageSafetyListeners(pageA);
        const safetyB = await attachPageSafetyListeners(pageB);
        await pageA.clock.setFixedTime(new Date('2026-12-01T08:00:00.000Z'));
        await pageB.clock.setFixedTime(new Date('2026-12-01T08:00:00.000Z'));

        await signInOwner(pageA);
        await expect(pageA.getByText('৳3,200').first()).toBeVisible();
        // `sharedApi` is already authenticated after Device A signs in, so Device B loads the workspace directly.
        await pageB.goto('/');
        await expect(pageB.getByText('৳3,200').first()).toBeVisible();

        await waitForServiceWorkerControl(pageA);
        await waitForServiceWorkerControl(pageB);

        // Take both devices offline and advance past due date (Dec 5 -> Dec 10)
        await ctxA.setOffline(true);
        await ctxB.setOffline(true);
        await pageA.clock.setFixedTime(new Date('2026-12-10T08:00:00.000Z'));
        await pageB.clock.setFixedTime(new Date('2026-12-10T08:00:00.000Z'));
        await pageA.reload();
        await pageB.reload();

        await expect(pageA.getByText('৳2,200').first()).toBeVisible();
        await expect(pageB.getByText('৳2,200').first()).toBeVisible();

        // Reconnect Device A and wait for its push to settle
        const pushesBeforeA = sharedApi.getPushCount();
        await ctxA.setOffline(false);
        await pageA.evaluate(() => {
          window.dispatchEvent(new Event('online'));
        });
        await expect.poll(() => sharedApi.getPushCount()).toBeGreaterThan(pushesBeforeA);
        await expect.poll(() => sharedApi.getRecords('recurringOccurrences').length).toBe(1);

        // Reconnect Device B and explicitly wait for Device B's push & conflict convergence
        const pushesBeforeB = sharedApi.getPushCount();
        await ctxB.setOffline(false);
        await pageB.evaluate(() => {
          window.dispatchEvent(new Event('online'));
        });
        await expect.poll(() => sharedApi.getPushCount()).toBeGreaterThan(pushesBeforeB);
        // On mobile (390px) the sync status label text is `hidden sm:inline`, so assert attachment.
        await expect(pageB.getByText(/Synced|Online/).first()).toBeAttached();

        expect(sharedApi.getRecords('recurringOccurrences')).toHaveLength(1);
        expect(sharedApi.getRecords('transactions')).toHaveLength(1);
        await expect(pageA.getByText('৳2,200').first()).toBeVisible();
        await expect(pageB.getByText('৳2,200').first()).toBeVisible();

        expect(safetyA.cspViolations).toEqual([]);
        expect(safetyA.pageErrors).toEqual([]);
        expect(safetyB.cspViolations).toEqual([]);
        expect(safetyB.pageErrors).toEqual([]);
      } finally {
        await ctxA.close();
        await ctxB.close();
      }
    },
  );
});

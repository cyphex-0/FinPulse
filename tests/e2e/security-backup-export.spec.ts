import { readFileSync } from 'node:fs';
import { E2E_FIXED_NOW_ISO, expect, navigateToRoute, signInOwner, test } from './support/fixtures';
import { buildDeterministicStarterRecords, makeTransactionRecord } from './support/seed-builders';

test.describe('PIN Lock, Recovery, Backup Export/Encrypt/Import, CSV & Drive Backup', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date(E2E_FIXED_NOW_ISO));
  });

  test('Local PIN lock blocks shortcuts/workspace and Forgotten-PIN online recovery preserves unsynced entry', async ({
    page,
    context,
    mockApi,
  }) => {
    const { records } = buildDeterministicStarterRecords({
      openingEffectiveDate: '2026-12-01',
      cashOpeningPaisa: 100000,
    });
    mockApi.seedRecords(records);
    await signInOwner(page);

    // Enable 4-digit PIN
    await navigateToRoute(page, 'settings');
    await page.getByRole('tab', { name: 'Security' }).click();
    await page.getByRole('button', { name: 'Enable PIN Lock' }).click();
    await page.locator('#pin-new').fill('2580');
    await page.locator('#pin-confirm').fill('2580');
    await page.getByRole('button', { name: 'Save PIN' }).click();
    await expect(page.getByRole('button', { name: 'Lock Now' })).toBeVisible();

    // Add an unsynced offline transaction
    await navigateToRoute(page, 'home');
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Quick add Transport expense' }).click();
    await page.getByRole('button', { name: '+ ৳50' }).click();
    await page.getByRole('button', { name: 'Save Expense' }).click();
    await expect(page.getByText('৳1,150').first()).toBeVisible();

    // Lock Now -> verify Locked title, blocked shortcuts, and wrong PIN rejected
    await navigateToRoute(page, 'settings');
    await page.getByRole('tab', { name: 'Security' }).click();
    await page.getByRole('button', { name: 'Lock Now' }).click();
    await expect(page).toHaveTitle('Locked · FinPulse');
    await expect(page.getByRole('heading', { name: 'Workspace Locked' })).toBeVisible();

    for (const key of ['n', 'i', 't', '/', 'p', 'Escape'] as const) {
      await page.keyboard.press(key);
    }
    await expect(page.getByRole('heading', { name: 'Workspace Locked' })).toBeVisible();
    await expect(page).toHaveTitle('Locked · FinPulse');

    await page.locator('input[name="pin"]').fill('1111');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('alert')).toBeVisible();

    // Recover forgotten PIN online via mocked Google credential without wiping unsynced data
    await context.setOffline(false);
    await page.getByRole('button', { name: 'Forgot PIN? Recover with Google' }).click();
    await page.getByTestId('mock-google-signin').click();

    await expect(page.getByRole('heading', { name: 'Workspace Locked' })).toBeHidden();
    await navigateToRoute(page, 'home');
    await expect(page.getByText('৳1,150').first()).toBeVisible();
  });

  test('Backup Export (Plain + Encrypted), Merge, Full Replace, CSV BOM/formula/negative safety & Drive list/restore', async ({
    page,
    mockApi,
  }) => {
    const { records, ids } = buildDeterministicStarterRecords({
      openingEffectiveDate: '2026-12-01',
      cashOpeningPaisa: 100000,
    });
    records.push(
      makeTransactionRecord({
        id: 'tx-csv-safety',
        kind: 'expense',
        date: '2026-12-15',
        totalAmountPaisa: 7500,
        walletId: ids.cashWalletId,
        subCategoryId: ids.foodSubId,
        tags: ['excel'],
        note: '=SUM(1+1)',
      }),
    );
    mockApi.seedRecords(records);
    await signInOwner(page);

    await navigateToRoute(page, 'settings');
    await page.getByRole('tab', { name: 'Backups' }).click();

    // 1. Export Full Ledger CSV: UTF-8 BOM, Bengali name, text formula neutralization, unprefixed negative amount
    const [csvDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export Full CSV' }).click(),
    ]);
    const csvBytes = readFileSync(await csvDownload.path());
    expect(csvBytes[0]).toBe(0xef);
    expect(csvBytes[1]).toBe(0xbb);
    expect(csvBytes[2]).toBe(0xbf);
    const csvText = csvBytes.toString('utf8');
    expect(csvText).toContain('মানিব্যাগ');
    expect(csvText).toContain("'=SUM(1+1)");
    expect(csvText).toContain(',-75,');
    expect(csvText).not.toContain(",'-75,");

    // 2. Export plain JSON backup (balance = 1000 + 200 - 75 = 1125)
    const [plainDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export JSON Backup' }).click(),
    ]);
    const plainPath = await plainDownload.path();

    // Add a newer local entry (balance = 1125 - 20 = 1105)
    await navigateToRoute(page, 'home');
    await page.getByRole('button', { name: 'Quick add Transport expense' }).click();
    await page.getByRole('button', { name: '+ ৳20' }).click();
    await page.getByRole('button', { name: 'Save Expense' }).click();
    await expect(page.getByText('৳1,105').first()).toBeVisible();

    // Merge older plain backup -> newer local edit survives (1105)
    await navigateToRoute(page, 'settings');
    await page.getByRole('tab', { name: 'Backups' }).click();
    await page.locator('input[name="backupFile"]').setInputFiles(plainPath);
    await expect(page.getByText('SHA-256 Integrity Verified')).toBeVisible();
    await page.getByRole('button', { name: 'Merge Backup (Keep Newer Edits)' }).click();
    await expect(page.getByText(/Merge complete/)).toBeVisible();

    await navigateToRoute(page, 'home');
    await expect(page.getByText('৳1,105').first()).toBeVisible();

    // 3. Export Encrypted JSON Backup (captures 1105), mutate local (1105 - 50 = 1055), then Full Replace back to 1105
    await navigateToRoute(page, 'settings');
    await page.getByRole('tab', { name: 'Backups' }).click();
    await page.locator('input[name="encryptBackup"]').check();
    await page.locator('#backup-export-pass').fill('StrongPass!2026');
    await page.locator('#backup-export-pass-confirm').fill('StrongPass!2026');
    const [encDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export Encrypted Backup' }).click(),
    ]);
    const encPath = await encDownload.path();

    await navigateToRoute(page, 'home');
    await page.getByRole('button', { name: 'Quick add Transport expense' }).click();
    await page.getByRole('button', { name: '+ ৳50' }).click();
    await page.getByRole('button', { name: 'Save Expense' }).click();
    await expect(page.getByText('৳1,055').first()).toBeVisible();

    await navigateToRoute(page, 'settings');
    await page.getByRole('tab', { name: 'Backups' }).click();
    await page.locator('input[name="backupFile"]').setInputFiles(encPath);
    await page.locator('#backup-import-pass').fill('WrongPass');
    await page.getByRole('button', { name: 'Decrypt & Verify' }).click();
    await expect(page.getByRole('alert')).toBeVisible();

    await page.locator('#backup-import-pass').fill('StrongPass!2026');
    await page.getByRole('button', { name: 'Decrypt & Verify' }).click();
    await expect(page.getByText('SHA-256 Integrity Verified')).toBeVisible();

    await page.getByRole('button', { name: 'Replace All Local Data…' }).click();
    await page.getByRole('button', { name: 'Continue to Final Confirm' }).click();
    await page.locator('input[name="replaceConfirm"]').fill('REPLACE');
    await page.getByRole('button', { name: 'Replace All Local Data', exact: true }).click();
    await expect(page.getByText(/Full Replace complete/)).toBeVisible();

    await navigateToRoute(page, 'home');
    await expect(page.getByText('৳1,105').first()).toBeVisible();

    // 4. Mocked Google Drive popup connect, upload, snapshot list & refresh
    await navigateToRoute(page, 'settings');
    await page.getByRole('tab', { name: 'Backups' }).click();
    await page.getByRole('button', { name: 'Connect Google Drive' }).click();
    await expect(page.getByText('Connected', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Backup to Drive Now' }).click();
    await expect(page.getByText(/Uploaded /)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Drive Snapshots (1)' })).toBeVisible();
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByRole('heading', { name: 'Drive Snapshots (1)' })).toBeVisible();
  });
});

import { E2E_FIXED_NOW_ISO, expect, navigateToRoute, signInOwner, test } from './support/fixtures';
import { buildDeterministicStarterRecords, makeEnvelope } from './support/seed-builders';

test.describe('Core PRD User Journeys (Journeys 1, 2, 3 & 5)', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date(E2E_FIXED_NOW_ISO));
  });

  test('Journey 1: First-time onboarding sets opening balances without distorting Income or Savings', async ({
    page,
    mockApi,
  }) => {
    await signInOwner(page);
    await expect(page.getByRole('dialog')).toBeVisible();

    const openingInputs = page.getByPlaceholder('0…');
    await openingInputs.nth(0).fill('300');
    await openingInputs.nth(1).fill('200');
    await openingInputs.nth(2).fill('47000');

    await page.getByRole('button', { name: 'Next Step' }).click();
    await page.getByRole('button', { name: 'Next Step' }).click();
    await page.getByPlaceholder('e.g. 5000…').fill('500');
    await page.getByPlaceholder('e.g. 3000…').fill('3000');
    await page.getByRole('button', { name: 'Next Step' }).click();
    await page.getByRole('button', { name: 'Skip & Finish' }).click();

    // Hero Available On-Budget Balance = ৳300 + ৳200 = ৳500
    await expect(page.getByText('৳500').first()).toBeVisible();
    await expect(page.getByText('মানিব্যাগ')).toBeVisible();

    // Opening balances must not distort Income or Monthly Savings (both remain ৳0)
    await navigateToRoute(page, 'analytics');
    await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();
    await expect(page.getByText('৳0').first()).toBeVisible();

    await navigateToRoute(page, 'wallets');
    await expect(page.getByText('৳47,000').first()).toBeVisible();
    await expect.poll(() => mockApi.getRecords('wallets').length).toBeGreaterThanOrEqual(3);
  });

  test('Journey 2: 2-second offline Transport quick-add with inline calculator & reconnect sync', async ({
    page,
    context,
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
    await expect(page.getByText('৳500').first()).toBeVisible();

    await context.setOffline(true);

    // Quick-add Transport via + ৳20 preset chip
    await page.getByRole('button', { name: 'Quick add Transport expense' }).click();
    await page.getByRole('button', { name: '+ ৳20' }).click();
    await page.getByRole('button', { name: 'Save Expense' }).click();

    await expect(page.getByText('৳480').first()).toBeVisible();
    // On mobile (390px) the sync status label text is `hidden sm:inline`, so assert attachment.
    await expect(page.getByText(/1 pending/).first()).toBeAttached();

    // Second Transport entry using inline calculator `20+35+15` -> 70
    await page.getByRole('button', { name: 'Quick add Transport expense' }).click();
    const drawer = page.getByRole('dialog');
    await drawer.locator('input[name="amount"]').fill('20+35+15');
    await expect(drawer.getByText('৳70')).toBeVisible();
    await page.getByRole('button', { name: 'Save Expense' }).click();

    await expect(page.getByText('৳410').first()).toBeVisible();
    await expect(page.getByText(/2 pending/).first()).toBeAttached();

    // Reconnect and sync
    await context.setOffline(false);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('online'));
    });
    await expect(page.getByText(/Synced|Online/).first()).toBeAttached();
    await expect.poll(() => mockApi.getRecords('transactions').length).toBeGreaterThanOrEqual(2);
  });

  test('Journey 3: Tuition Mark Paid (Cash ৳5,000) + Transfer ৳3,000 to Off-Budget Savings', async ({
    page,
    mockApi,
  }) => {
    const { records, ids } = buildDeterministicStarterRecords({
      openingEffectiveDate: '2026-12-01',
      cashOpeningPaisa: 30000,
      bkashOpeningPaisa: 20000,
      savingsOpeningPaisa: 4700000,
    });
    records.push({
      table: 'tuitionStudents',
      record: {
        ...makeEnvelope('e2e-student-amina'),
        name: 'Amina',
        monthlyFeePaisa: 500000,
        expectedSalaryDay: 5,
        defaultWalletId: ids.cashWalletId,
        isArchived: false,
        archivedFromMonth: null,
        note: null,
      },
    });
    mockApi.seedRecords(records);

    await signInOwner(page);
    await navigateToRoute(page, 'wallets');
    await page.getByRole('tab', { name: 'Tuition' }).click();
    await expect(page.getByText('Amina')).toBeVisible();
    await expect(page.getByText('UNPAID', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Mark Paid' }).click();
    await page.getByRole('button', { name: 'Confirm Payment' }).click();
    await expect(page.getByText('PAID', { exact: true })).toBeVisible();

    // Transfer ৳3,000 from মানিব্যাগ -> Savings Wallet
    await navigateToRoute(page, 'home');
    await expect(page.getByText('৳5,500').first()).toBeVisible();
    await page.getByRole('button', { name: 'Transfer', exact: true }).click();

    const transferDialog = page.getByRole('dialog');
    await transferDialog.locator('select[name="targetWalletId"]').selectOption(ids.savingsWalletId);
    await transferDialog.locator('input[name="amount"]').fill('3000');
    await page.getByRole('button', { name: 'Save Transfer' }).click();

    // On-Budget = 5500 - 3000 = 2500; Monthly Savings = 3000; Total Wealth = 50000
    await expect(page.getByText('৳2,500').first()).toBeVisible();
    await expect(page.getByText('৳3,000').first()).toBeVisible();

    await navigateToRoute(page, 'wallets');
    await page.getByRole('tab', { name: 'Savings' }).click();
    await expect(page.getByText('৳50,000').first()).toBeVisible();
  });

  test('Journey 5: Partial loan repayment into Off-Budget Savings isolates On-Budget & Income', async ({
    page,
    mockApi,
  }) => {
    const { records, ids } = buildDeterministicStarterRecords({
      openingEffectiveDate: '2026-12-01',
      cashOpeningPaisa: 30000,
      bkashOpeningPaisa: 20000,
      savingsOpeningPaisa: 4700000,
    });
    records.push(
      {
        table: 'contacts',
        record: {
          ...makeEnvelope('e2e-contact-rahim'),
          name: 'Rahim',
          direction: 'receivable',
          dueDate: null,
          note: null,
          isArchived: false,
        },
      },
      {
        table: 'debtEntries',
        record: {
          ...makeEnvelope('e2e-debt-rahim-open'),
          contactId: 'e2e-contact-rahim',
          eventType: 'old_existing_due',
          amountPaisa: 500000,
          date: '2026-12-01',
          walletId: null,
          linkedTransactionId: null,
          countsTowardMonthlySavings: null,
          note: 'Old loan',
        },
      },
    );
    mockApi.seedRecords(records);

    await signInOwner(page);
    await navigateToRoute(page, 'wallets');
    await page.getByRole('tab', { name: 'Receivables' }).click();
    await expect(page.getByText('Rahim')).toBeVisible();
    await expect(page.getByText('৳5,000').first()).toBeVisible();

    await page.getByRole('button', { name: 'Receive Payment' }).click();
    const repayDialog = page.getByRole('dialog');
    await repayDialog.locator('input[name="amount"]').fill('3000');
    await repayDialog.locator('select[name="walletId"]').selectOption(ids.savingsWalletId);
    await page.getByRole('button', { name: 'Confirm Repayment' }).click();

    // Rahim balance drops to ৳2,000; Home On-Budget stays ৳500; Savings rises to ৳50,000
    await expect(page.getByText('৳2,000').first()).toBeVisible();
    await navigateToRoute(page, 'home');
    await expect(page.getByText('৳500').first()).toBeVisible();
    await expect(page.getByText('৳0').first()).toBeVisible(); // Monthly Savings stays ৳0 (L157 OFF)
    await navigateToRoute(page, 'wallets');
    await page.getByRole('tab', { name: 'Savings' }).click();
    await expect(page.getByText('৳50,000').first()).toBeVisible();
  });
});

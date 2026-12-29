/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db';
import {
  addDebtEntry,
  createContactWithInitialDebt,
} from '../../src/client/features/debts/debt-service';
import {
  createIncomeTransaction,
  findDefaultTuitionSubCategory,
  updateIncludeDirectRepaymentsInMonthlySavings,
} from '../../src/client/features/income/income-service';
import {
  buildStarterOnboardingDraft,
  completeOnboarding,
} from '../../src/client/features/onboarding/onboarding-service';
import { createTuitionStudent } from '../../src/client/features/tuition/tuition-service';
import { createSyncOutbox } from '../../src/client/sync/outbox';
import { SESSION_COOKIE_NAME } from '../../src/shared/auth';
import { syncPullResponseSchema, syncPushResponseSchema } from '../../src/shared/sync';
import { signSessionJwt } from '../../src/worker/auth/session';
import { createApp } from '../../src/worker/index';

const TEST_ALLOWED_EMAIL = 'owner@example.invalid';
const TEST_CLIENT_ID = 'test-google-client-id.apps.example.invalid';
const TEST_SESSION_SECRET = 'synthetic-test-secret-key-at-least-32-bytes-0007';
const BASE_NOW = new Date('2026-12-30T12:00:00.000Z');
const openDbs: FinPulseDatabase[] = [];

function getTestMigrations(): D1Migration[] {
  const candidate: unknown = Reflect.get(env, 'TEST_MIGRATIONS');
  if (!Array.isArray(candidate)) {
    throw new Error('TEST_MIGRATIONS binding is missing.');
  }
  return candidate as D1Migration[];
}

function makeEnv(): CloudflareBindings {
  return {
    ...env,
    ALLOWED_EMAIL: TEST_ALLOWED_EMAIL,
    GOOGLE_CLIENT_ID: TEST_CLIENT_ID,
    SESSION_JWT_SECRET: TEST_SESSION_SECRET,
  };
}

async function resetTables(): Promise<void> {
  const reverseSqlTables = [
    'category_reallocations',
    'debt_entries',
    'recurring_occurrences',
    'quick_templates',
    'transaction_splits',
    'transactions',
    'recurring_rules',
    'monthly_goals',
    'savings_goals',
    'tuition_students',
    'contacts',
    'wallets',
    'categories',
    'app_preferences',
  ];
  await env.DB.batch([
    ...reverseSqlTables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
    env.DB.prepare(
      "UPDATE sync_state SET current_seq = 0, updated_at = '1970-01-01T00:00:00.000Z' WHERE id = 1",
    ),
  ]);
}

async function mintCookie(): Promise<string> {
  const token = await signSessionJwt(
    {
      sub: 'owner-sub',
      email: TEST_ALLOWED_EMAIL,
      displayName: 'Owner',
      pictureUrl: null,
    },
    new TextEncoder().encode(TEST_SESSION_SECRET),
    BASE_NOW,
  );
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function makeDb(name: string): FinPulseDatabase {
  const db = createFinPulseDb(name, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  openDbs.push(db);
  return db;
}

describe('Phase 7 -> D1 sync integration', () => {
  beforeAll(async () => {
    await applyD1Migrations(env.DB, getTestMigrations());
  });

  beforeEach(async () => {
    await resetTables();
  });

  afterEach(async () => {
    await Promise.all(openDbs.splice(0).map((db) => db.delete()));
  });

  it('pushes and pulls tuition students, Off-Budget tuition income, contacts, old_existing_due, wallet-linked debt_movement pairs, and PRD L157 toggle cleanly through D1', async () => {
    const db = makeDb('phase7-d1-sync');
    const outbox = createSyncOutbox(db, {
      getDeviceId: () => Promise.resolve('dev-p7-d1'),
      now: () => BASE_NOW,
    });

    const draft = buildStarterOnboardingDraft({
      currentMonthKey: '2026-12',
      deviceId: 'dev-p7-d1',
      nowIso: BASE_NOW.toISOString(),
    });
    const walletsDraft = draft.wallets.map((w) =>
      w.name === 'মানিব্যাগ'
        ? { ...w, openingBalancePaisa: 1000000 }
        : w.name === 'Savings Wallet'
          ? { ...w, openingBalancePaisa: 4700000 }
          : w,
    );
    await completeOnboarding(outbox, db, {
      currentMonthKey: '2026-12',
      wallets: walletsDraft,
      categories: draft.categories,
    });

    const wallets = await db.wallets.toArray();
    const cash = wallets.find((w) => w.name === 'মানিব্যাগ');
    const savings = wallets.find((w) => w.name === 'Savings Wallet');
    const tuitionCat = findDefaultTuitionSubCategory(await db.categories.toArray());
    if (!cash || !savings || !tuitionCat) {
      throw new Error('Expected starter cash/savings wallets and Tuition sub-category.');
    }

    // PRD L157 toggle ON
    await updateIncludeDirectRepaymentsInMonthlySavings(outbox, db, true);

    // Tuition student + direct Off-Budget tuition income
    const student = await createTuitionStudent(outbox, db, {
      id: 'st-p7-1',
      name: 'তানভীর',
      monthlyFeePaisa: 500000,
      expectedSalaryDay: 31,
      defaultWalletId: savings.id,
    });
    await createIncomeTransaction(outbox, db, {
      id: 'tx-p7-tuition',
      walletId: savings.id,
      totalAmountPaisa: 500000,
      date: '2026-12-30',
      subCategoryId: tuitionCat.id,
      tuitionStudentId: student.id,
      tags: ['tuition'],
      note: 'Direct to Savings',
    });

    // Receivable with wallet movement + partial repayment directly into Off-Budget Savings
    const { contact: rahim } = await createContactWithInitialDebt(outbox, db, {
      contactId: 'ct-p7-rahim',
      debtEntryId: 'de-p7-loan',
      transactionId: 'tx-p7-loan',
      name: 'Rahim',
      direction: 'receivable',
      dueDate: '2027-01-15',
      eventType: 'new_with_wallet',
      amountPaisa: 500000,
      date: '2026-12-28',
      walletId: cash.id,
      note: 'Friend loan',
    });
    await addDebtEntry(outbox, db, {
      debtEntryId: 'de-p7-repay',
      transactionId: 'tx-p7-repay',
      contactId: rahim.id,
      eventType: 'repayment',
      amountPaisa: 300000,
      date: '2026-12-30',
      walletId: savings.id,
      note: 'Repaid to Savings',
    });

    // Old existing payable (zero wallet movement)
    await createContactWithInitialDebt(outbox, db, {
      contactId: 'ct-p7-old',
      debtEntryId: 'de-p7-old',
      name: 'Old Lender',
      direction: 'payable',
      eventType: 'old_existing_due',
      amountPaisa: 200000,
      date: '2026-12-01',
    });

    const dirty = await outbox.listDirtyEntries();
    const app = createApp({ now: () => BASE_NOW });
    const cookie = await mintCookie();

    // Push in chunks of 49 respecting Phase 0 D1 50-statement batch cap
    for (let i = 0; i < dirty.length; i += 49) {
      const chunk = dirty.slice(i, i + 49).map((entry) => entry.record);
      const pushRes = await app.request(
        '/api/sync/push',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({ records: chunk }),
        },
        makeEnv(),
      );
      expect(pushRes.status).toBe(200);
      const parsed = syncPushResponseSchema.parse(await pushRes.json());
      expect(parsed.results.filter((r) => r.status === 'rejected')).toEqual([]);
    }

    // Pull back and confirm every Phase 7 entity round-tripped cleanly
    const pulledCounts = new Map<string, number>();
    let sawToggleOn = false;
    let sawBengaliStudent = false;
    let token: string | null = null;
    do {
      const url =
        token !== null
          ? `/api/sync/pull?sinceSeq=0&limit=100&token=${encodeURIComponent(token)}`
          : '/api/sync/pull?sinceSeq=0&limit=100';
      const pullRes = await app.request(url, { headers: { cookie } }, makeEnv());
      expect(pullRes.status).toBe(200);
      const page = syncPullResponseSchema.parse(await pullRes.json());
      for (const item of page.changes) {
        pulledCounts.set(item.table, (pulledCounts.get(item.table) ?? 0) + 1);
        if (item.table === 'appPreferences') {
          sawToggleOn = item.record.includeDirectRepaymentsInMonthlySavings;
        }
        if (item.table === 'tuitionStudents' && item.record.name === 'তানভীর') {
          sawBengaliStudent = true;
        }
      }
      token = page.hasMore ? page.nextToken : null;
    } while (token !== null);

    expect(sawToggleOn).toBe(true);
    expect(sawBengaliStudent).toBe(true);
    expect(pulledCounts.get('tuitionStudents')).toBe(1);
    expect(pulledCounts.get('contacts')).toBe(2);
    expect(pulledCounts.get('debtEntries')).toBe(3);
    expect(pulledCounts.get('transactions')).toBe(3); // 1 tuition income + 2 debt_movements
  });
});

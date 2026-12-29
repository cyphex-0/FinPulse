import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountingSnapshot } from '../../src/shared/accounting/types';
import { utcToLocalDate, utcToLocalTimeHHMM } from '../../src/shared/calendar';
import { createFinPulseDb, type FinPulseDatabase } from '../../src/client/db';
import {
  countActiveExpensesOnDate,
  evaluateInAppReminders,
} from '../../src/client/features/reminders/reminder-engine';
import {
  dismissReminderForDay,
  readActiveReminderDismissals,
} from '../../src/client/features/reminders/reminder-storage';
import { createDefaultPreferences } from '../../src/shared/seeds';
import type { Transaction } from '../../src/shared/schema';

const openDbs: FinPulseDatabase[] = [];

function makeDb(name: string): FinPulseDatabase {
  const db = createFinPulseDb(name, {
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
  openDbs.push(db);
  return db;
}

function makeTx(
  overrides: Partial<Transaction> & Pick<Transaction, 'id' | 'kind' | 'date'>,
): Transaction {
  return {
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
    deletedAt: null,
    deviceId: 'dev-rem',
    syncSeq: 0,
    occurredAt: '2026-12-30T10:00:00.000Z',
    totalAmountPaisa: 10000,
    walletId: 'w1',
    targetWalletId: overrides.kind === 'transfer' ? 'w2' : null,
    linkedParentTransactionId: null,
    subCategoryId: overrides.kind === 'expense' || overrides.kind === 'income' ? 'c1' : null,
    isSplit: false,
    necessity: 'essential',
    tags: [],
    note: null,
    tuitionStudentId: null,
    recurringRuleId: null,
    recurringCycleKey: null,
    sourceDebtEntryId: overrides.kind === 'debt_movement' ? 'd1' : null,
    ...overrides,
  };
}

function makeSnapshot(partial?: Partial<AccountingSnapshot>): AccountingSnapshot {
  return {
    wallets: [],
    categories: [],
    transactions: [],
    transactionSplits: [],
    recurringRules: [],
    recurringOccurrences: [],
    tuitionStudents: [],
    contacts: [],
    debtEntries: [],
    monthlyGoals: [],
    savingsGoals: [],
    categoryReallocations: [],
    ...partial,
  };
}

describe('reminder-engine & reminder-storage (Option C offline banners)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
    vi.useRealTimers();
  });

  it('triggers daily check-in at 22:00 Asia/Dhaka strictly when 0 active expenses exist today (ignoring income/transfers/adjustments/debt/deleted)', () => {
    const prefs = createDefaultPreferences({
      deviceId: 'dev-rem',
      nowIso: '2026-12-30T00:00:00.000Z',
    });

    // Only non-expense and soft-deleted expense transactions exist on 2026-12-30.
    const nonExpenseTxs: Transaction[] = [
      makeTx({ id: 't-inc', kind: 'income', date: '2026-12-30' }),
      makeTx({ id: 't-tr', kind: 'transfer', date: '2026-12-30' }),
      makeTx({ id: 't-adj', kind: 'balance_adjustment', date: '2026-12-30' }),
      makeTx({ id: 't-debt', kind: 'debt_movement', date: '2026-12-30' }),
      makeTx({
        id: 't-del',
        kind: 'expense',
        date: '2026-12-30',
        deletedAt: '2026-12-30T11:00:00.000Z',
      }),
      makeTx({ id: 't-yest', kind: 'expense', date: '2026-12-29' }),
    ];
    expect(countActiveExpensesOnDate(nonExpenseTxs, '2026-12-30')).toBe(0);

    // 21:59 Asia/Dhaka (15:59:59Z) -> NO banner.
    vi.setSystemTime(new Date('2026-12-30T15:59:59.000Z'));
    const before = evaluateInAppReminders({
      snapshot: makeSnapshot({ transactions: nonExpenseTxs }),
      preferences: prefs,
      todayLocalDate: utcToLocalDate(Date.now(), 'Asia/Dhaka'),
      localTimeHHMM: utcToLocalTimeHHMM(Date.now(), 'Asia/Dhaka'),
      nowMs: Date.now(),
      dismissals: {},
      backupStatus: null,
    });
    expect(before.some((b) => b.kind === 'daily_checkin')).toBe(false);

    // 22:00 Asia/Dhaka (16:00:05Z) -> daily check-in banner APPEARS!
    vi.setSystemTime(new Date('2026-12-30T16:00:05.000Z'));
    const at22 = evaluateInAppReminders({
      snapshot: makeSnapshot({ transactions: nonExpenseTxs }),
      preferences: prefs,
      todayLocalDate: utcToLocalDate(Date.now(), 'Asia/Dhaka'),
      localTimeHHMM: utcToLocalTimeHHMM(Date.now(), 'Asia/Dhaka'),
      nowMs: Date.now(),
      dismissals: {},
      backupStatus: null,
    });
    expect(at22.some((b) => b.kind === 'daily_checkin')).toBe(true);

    // Logging 1 real active expense today suppresses the banner.
    const withExpense = [
      ...nonExpenseTxs,
      makeTx({ id: 't-exp', kind: 'expense', date: '2026-12-30' }),
    ];
    expect(countActiveExpensesOnDate(withExpense, '2026-12-30')).toBe(1);
    const afterLog = evaluateInAppReminders({
      snapshot: makeSnapshot({ transactions: withExpense }),
      preferences: prefs,
      todayLocalDate: utcToLocalDate(Date.now(), 'Asia/Dhaka'),
      localTimeHHMM: utcToLocalTimeHHMM(Date.now(), 'Asia/Dhaka'),
      nowMs: Date.now(),
      dismissals: {},
      backupStatus: null,
    });
    expect(afterLog.some((b) => b.kind === 'daily_checkin')).toBe(false);
  });

  it('surfaces upcoming/overdue bills, expected/overdue tuitions, pluggable weekly backup hook, and structured amountPaisa (no baked ৳)', () => {
    const prefs = createDefaultPreferences({
      deviceId: 'dev-rem',
      nowIso: '2026-12-30T00:00:00.000Z',
    });
    vi.setSystemTime(new Date('2026-12-30T10:00:00.000Z')); // 16:00 Asia/Dhaka

    const snapshot = makeSnapshot({
      recurringRules: [
        {
          id: 'r-over',
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-11-01T00:00:00.000Z',
          deletedAt: null,
          deviceId: 'dev-rem',
          syncSeq: 0,
          title: 'Overdue Gas',
          amountPaisa: 108000,
          subCategoryId: 'c1',
          defaultWalletId: 'w1',
          frequency: 'monthly',
          dueDay: 20,
          anchorDate: '2026-11-20',
          mode: 'reserve_manual',
          isPaused: false,
          necessity: 'essential',
          tags: [],
          note: null,
        },
        {
          id: 'r-soon',
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
          deletedAt: null,
          deviceId: 'dev-rem',
          syncSeq: 0,
          title: 'Internet',
          amountPaisa: 80000,
          subCategoryId: 'c1',
          defaultWalletId: 'w1',
          frequency: 'monthly',
          dueDay: 31,
          anchorDate: '2026-12-31',
          mode: 'auto_deduct',
          isPaused: false,
          necessity: 'essential',
          tags: [],
          note: null,
        },
      ],
      recurringOccurrences: [
        {
          id: 'o-over',
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-11-01T00:00:00.000Z',
          deletedAt: null,
          deviceId: 'dev-rem',
          syncSeq: 0,
          ruleId: 'r-over',
          cycleKey: '2026-11',
          scheduledDate: '2026-11-20',
          status: 'pending',
          actualAmountPaisa: null,
          linkedTransactionId: null,
        },
      ],
      tuitionStudents: [
        {
          id: 's-1',
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
          deletedAt: null,
          deviceId: 'dev-rem',
          syncSeq: 0,
          name: 'Amina',
          monthlyFeePaisa: 400000,
          expectedSalaryDay: 28,
          defaultWalletId: 'w1',
          isArchived: false,
          archivedFromMonth: null,
          note: null,
        },
      ],
    });

    // Without backup hook registered => NO weekly backup banner.
    const noBackup = evaluateInAppReminders({
      snapshot,
      preferences: prefs,
      todayLocalDate: '2026-12-30',
      localTimeHHMM: '16:00',
      nowMs: Date.now(),
      dismissals: {},
      backupStatus: null,
    });
    expect(noBackup.map((b) => [b.kind, b.id])).toEqual([
      ['bill_overdue', 'bill:r-over:2026-11'],
      ['bill_overdue', 'bill:r-over:2026-12'],
      ['tuition_overdue', 'tuition:s-1:2026-12'],
      ['bill_upcoming', 'bill:r-soon:2026-12'],
    ]);
    // Privacy Mask guard: zero raw currency symbols baked into title/description strings.
    for (const b of noBackup) {
      expect(b.title).not.toContain('৳');
      expect(b.description).not.toContain('৳');
    }
    expect(noBackup[0]?.amountPaisa).toBe(108000);
    expect(noBackup[2]?.amountPaisa).toBe(400000);

    // With backup hook registered and last backup 8 days ago => weekly_backup banner appears!
    const withBackup = evaluateInAppReminders({
      snapshot,
      preferences: prefs,
      todayLocalDate: '2026-12-30',
      localTimeHHMM: '16:00',
      nowMs: Date.now(),
      dismissals: {},
      backupStatus: {
        lastBackupAt: '2026-12-22T09:00:00.000Z',
        daysThreshold: 7,
      },
    });
    expect(withBackup[withBackup.length - 1]?.kind).toBe('weekly_backup');

    // Fresh backup (2 days ago) => suppresses backup banner.
    const recentBackup = evaluateInAppReminders({
      snapshot,
      preferences: prefs,
      todayLocalDate: '2026-12-30',
      localTimeHHMM: '16:00',
      nowMs: Date.now(),
      dismissals: {},
      backupStatus: {
        lastBackupAt: '2026-12-28T09:00:00.000Z',
        daysThreshold: 7,
      },
    });
    expect(recentBackup.some((b) => b.kind === 'weekly_backup')).toBe(false);
  });

  it('persists per-day dismissals in localState and prunes them cleanly on Asia/Dhaka midnight rollover', async () => {
    const db = makeDb('rem-storage-1');

    // 2026-12-31 23:59 Asia/Dhaka (17:59:59Z)
    vi.setSystemTime(new Date('2026-12-31T17:59:59.000Z'));
    const dec31 = utcToLocalDate(Date.now(), 'Asia/Dhaka');
    expect(dec31).toBe('2026-12-31');

    const saved = await dismissReminderForDay(db, 'daily-checkin', dec31);
    expect(saved['daily-checkin']).toBe('2026-12-31');
    expect(await readActiveReminderDismissals(db, dec31)).toEqual({
      'daily-checkin': '2026-12-31',
    });

    // 2027-01-01 00:00 Asia/Dhaka (18:00:05Z) -> prior-day dismissal resets automatically!
    vi.setSystemTime(new Date('2026-12-31T18:00:05.000Z'));
    const jan1 = utcToLocalDate(Date.now(), 'Asia/Dhaka');
    expect(jan1).toBe('2027-01-01');
    expect(await readActiveReminderDismissals(db, jan1)).toEqual({});
  });
});

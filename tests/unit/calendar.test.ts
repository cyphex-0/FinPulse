import { describe, expect, it } from 'vitest';
import {
  addDaysToLocalDate,
  addMonths,
  clampDayToMonth,
  compareMonthKeys,
  daysInMonth,
  enumerateCompletedMonths,
  enumerateMonths,
  getIsoWeekKey,
  getLastCompletedMonths,
  getRecurringCycleKey,
  isLeapYear,
  isValidLocalDate,
  isValidMonthKey,
  isValidTimeZone,
  listScheduledDatesInMonth,
  nextMonth,
  prevMonth,
  remainingDaysInMonth,
  utcToLocalDate,
  utcToLocalMonthKey,
  utcToLocalTimeHHMM,
} from '../../src/shared/calendar.ts';

describe('calendar & timezone helpers (Asia/Dhaka default)', () => {
  it('validates IANA timezones, Gregorian local dates, and month keys', () => {
    expect(isValidTimeZone('Asia/Dhaka')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Invalid/No_Such_Zone')).toBe(false);

    expect(isValidLocalDate('2024-02-29')).toBe(true);
    expect(isValidLocalDate('2026-02-29')).toBe(false);
    expect(isValidLocalDate('2026-13-01')).toBe(false);
    expect(isValidLocalDate('2026-04-31')).toBe(false);
    expect(isValidLocalDate('2026-12-31')).toBe(true);
    expect(isValidLocalDate('2026-1-5')).toBe(false);

    expect(isValidMonthKey('2026-01')).toBe(true);
    expect(isValidMonthKey('2026-12')).toBe(true);
    expect(isValidMonthKey('2026-00')).toBe(false);
    expect(isValidMonthKey('2026-13')).toBe(false);
    expect(isValidMonthKey('2026-1')).toBe(false);
  });

  it('converts UTC timestamps across Asia/Dhaka midnight rollover boundaries', () => {
    // 2026-12-31T18:05:00Z + 06:00 = 2027-01-01 00:05 local
    expect(utcToLocalDate('2026-12-31T18:05:00Z')).toBe('2027-01-01');
    expect(utcToLocalMonthKey('2026-12-31T18:05:00Z')).toBe('2027-01');
    expect(utcToLocalTimeHHMM('2026-12-31T18:05:00Z')).toBe('00:05');

    // 2026-12-31T17:59:59Z + 06:00 = 2026-12-31 23:59 local
    expect(utcToLocalDate('2026-12-31T17:59:59Z')).toBe('2026-12-31');
    expect(utcToLocalMonthKey('2026-12-31T17:59:59Z')).toBe('2026-12');
    expect(utcToLocalTimeHHMM('2026-12-31T17:59:59Z')).toBe('23:59');

    // Supports explicit timezone override, Date, and epoch ms
    const ms = Date.parse('2026-12-31T18:05:00Z');
    expect(utcToLocalDate(ms, 'UTC')).toBe('2026-12-31');
    expect(utcToLocalDate(new Date(ms), 'Asia/Dhaka')).toBe('2027-01-01');
    expect(() => utcToLocalDate('not-a-date')).toThrow();
    expect(() => utcToLocalDate('2026-12-31T18:05:00Z', 'Mars/Olympus')).toThrow();
  });

  it('handles leap years, daysInMonth, and 29/30/31 month-end clamping', () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2026)).toBe(false);

    expect(daysInMonth('2024-02')).toBe(29);
    expect(daysInMonth('2026-02')).toBe(28);
    expect(daysInMonth('2026-04')).toBe(30);
    expect(daysInMonth('2026-12')).toBe(31);

    expect(clampDayToMonth('2024-02', 31)).toBe('2024-02-29');
    expect(clampDayToMonth('2024-02', 30)).toBe('2024-02-29');
    expect(clampDayToMonth('2024-02', 29)).toBe('2024-02-29');
    expect(clampDayToMonth('2026-02', 29)).toBe('2026-02-28');
    expect(clampDayToMonth('2026-02', 31)).toBe('2026-02-28');
    expect(clampDayToMonth('2026-04', 31)).toBe('2026-04-30');
    expect(clampDayToMonth('2026-12', 15)).toBe('2026-12-15');
    expect(() => clampDayToMonth('2026-02', 0)).toThrow();
    expect(() => clampDayToMonth('2026-02', 32)).toThrow();
  });

  it('computes inclusive remainingDaysInMonth (D_rem >= 1) for past, active, and future months', () => {
    expect(remainingDaysInMonth('2026-12', '2026-12-01')).toBe(31);
    expect(remainingDaysInMonth('2026-12', '2026-12-29')).toBe(3);
    expect(remainingDaysInMonth('2026-12', '2026-12-31')).toBe(1);
    // Past month clamps to 1
    expect(remainingDaysInMonth('2026-11', '2026-12-10')).toBe(1);
    // Future month returns full daysInMonth
    expect(remainingDaysInMonth('2027-02', '2026-12-10')).toBe(28);
    expect(remainingDaysInMonth('2024-02', '2024-01-10')).toBe(29);
  });

  it('navigates days and monthKeys cleanly across year boundaries', () => {
    expect(addDaysToLocalDate('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDaysToLocalDate('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDaysToLocalDate('2026-03-01', -1)).toBe('2026-02-28');

    expect(prevMonth('2027-01')).toBe('2026-12');
    expect(nextMonth('2026-12')).toBe('2027-01');
    expect(addMonths('2026-11', 3)).toBe('2027-02');
    expect(addMonths('2027-02', -14)).toBe('2025-12');
    expect(compareMonthKeys('2026-12', '2027-01')).toBeLessThan(0);
    expect(compareMonthKeys('2027-01', '2027-01')).toBe(0);
    expect(compareMonthKeys('2027-02', '2027-01')).toBeGreaterThan(0);
  });

  it('enumerates inclusive and completed months', () => {
    expect(enumerateMonths('2026-11', '2027-02')).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(enumerateMonths('2027-02', '2027-01')).toEqual([]);

    expect(enumerateCompletedMonths('2026-10', '2027-01')).toEqual([
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
    expect(enumerateCompletedMonths('2027-01', '2027-01')).toEqual([]);

    expect(getLastCompletedMonths('2027-01', 3)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(getLastCompletedMonths('2027-01', 3, '2026-11')).toEqual(['2026-11', '2026-12']);
    expect(getLastCompletedMonths('2027-01', 3, '2027-01')).toEqual([]);
  });

  it('derives deterministic cycleKeys and ISO week labels', () => {
    // Weekly uses anchored scheduled local date YYYY-MM-DD (never YYYY-MM)
    expect(getRecurringCycleKey('weekly', '2026-12-09')).toBe('2026-12-09');
    expect(getRecurringCycleKey('weekly', '2026-12-09')).not.toBe('2026-12');
    expect(getRecurringCycleKey('monthly', '2026-02-28')).toBe('2026-02');
    expect(getRecurringCycleKey('quarterly', '2026-03-31')).toBe('2026-Q1');
    expect(getRecurringCycleKey('quarterly', '2026-10-05')).toBe('2026-Q4');
    expect(getRecurringCycleKey('yearly', '2026-02-28')).toBe('2026');

    expect(getIsoWeekKey('2026-12-31')).toBe('2026-W53');
    expect(getIsoWeekKey('2027-01-04')).toBe('2027-W01');
  });

  it('lists scheduled recurring dates per month honoring anchorDate and due-month gating', () => {
    // Weekly anchored Wed 2026-12-02 produces 5 occurrences in December 2026
    expect(
      listScheduledDatesInMonth(
        { frequency: 'weekly', dueDay: 2, anchorDate: '2026-12-02' },
        '2026-12',
      ),
    ).toEqual([
      { cycleKey: '2026-12-02', scheduledDate: '2026-12-02' },
      { cycleKey: '2026-12-09', scheduledDate: '2026-12-09' },
      { cycleKey: '2026-12-16', scheduledDate: '2026-12-16' },
      { cycleKey: '2026-12-23', scheduledDate: '2026-12-23' },
      { cycleKey: '2026-12-30', scheduledDate: '2026-12-30' },
    ]);

    // Monthly dueDay 31 clamps cleanly in Feb 2026 (28) and Feb 2028 (29)
    expect(
      listScheduledDatesInMonth(
        { frequency: 'monthly', dueDay: 31, anchorDate: '2026-01-31' },
        '2026-02',
      ),
    ).toEqual([{ cycleKey: '2026-02', scheduledDate: '2026-02-28' }]);
    expect(
      listScheduledDatesInMonth(
        { frequency: 'monthly', dueDay: 31, anchorDate: '2026-01-31' },
        '2028-02',
      ),
    ).toEqual([{ cycleKey: '2028-02', scheduledDate: '2028-02-29' }]);

    // Quarterly anchored in 2026-01 fires in 2026-04 and NOT in 2026-02 or 2026-03
    expect(
      listScheduledDatesInMonth(
        { frequency: 'quarterly', dueDay: 31, anchorDate: '2026-01-31' },
        '2026-02',
      ),
    ).toEqual([]);
    expect(
      listScheduledDatesInMonth(
        { frequency: 'quarterly', dueDay: 31, anchorDate: '2026-01-31' },
        '2026-04',
      ),
    ).toEqual([{ cycleKey: '2026-Q2', scheduledDate: '2026-04-30' }]);

    // Yearly anchored in 2024-02-29 fires only in February, clamped to Feb 28 in non-leap years
    expect(
      listScheduledDatesInMonth(
        { frequency: 'yearly', dueDay: 29, anchorDate: '2024-02-29' },
        '2026-03',
      ),
    ).toEqual([]);
    expect(
      listScheduledDatesInMonth(
        { frequency: 'yearly', dueDay: 29, anchorDate: '2024-02-29' },
        '2026-02',
      ),
    ).toEqual([{ cycleKey: '2026', scheduledDate: '2026-02-28' }]);
    expect(
      listScheduledDatesInMonth(
        { frequency: 'yearly', dueDay: 29, anchorDate: '2024-02-29' },
        '2023-02',
      ),
    ).toEqual([]);
  });
});

import { DEFAULT_TIMEZONE } from './constants';

export type LocalDate = string; // YYYY-MM-DD
export type MonthKey = string; // YYYY-MM
export type RecurringFrequency = 'weekly' | 'monthly' | 'quarterly' | 'yearly';

export interface ScheduledOccurrenceDate {
  cycleKey: string;
  scheduledDate: LocalDate;
}

const LOCAL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_KEY_RE = /^(\d{4})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;
const MAX_FORMATTER_CACHE_SIZE = 32;

const DATE_PARTS_FORMATTERS = new Map<string, Intl.DateTimeFormat>();
const TIME_PARTS_FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function getDatePartsFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = DATE_PARTS_FORMATTERS.get(timeZone);
  if (cached) {
    return cached;
  }
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  if (DATE_PARTS_FORMATTERS.size < MAX_FORMATTER_CACHE_SIZE) {
    DATE_PARTS_FORMATTERS.set(timeZone, formatter);
  }
  return formatter;
}

function getTimePartsFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = TIME_PARTS_FORMATTERS.get(timeZone);
  if (cached) {
    return cached;
  }
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  if (TIME_PARTS_FORMATTERS.size < MAX_FORMATTER_CACHE_SIZE) {
    TIME_PARTS_FORMATTERS.set(timeZone, formatter);
  }
  return formatter;
}

function toValidDate(utc: string | number | Date): Date {
  const date = utc instanceof Date ? new Date(utc.getTime()) : new Date(utc);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid UTC timestamp.');
  }
  return date;
}

function parseMonthParts(monthKey: string): { year: number; month: number } {
  const match = MONTH_KEY_RE.exec(monthKey);
  if (!match) {
    throw new RangeError(`Invalid monthKey: "${monthKey}". Expected YYYY-MM.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new RangeError(`Invalid month in monthKey: "${monthKey}".`);
  }
  return { year, month };
}

function parseLocalDateParts(localDate: string): { year: number; month: number; day: number } {
  const match = LOCAL_DATE_RE.exec(localDate);
  if (!match) {
    throw new RangeError(`Invalid localDate: "${localDate}". Expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) {
    throw new RangeError(`Invalid month in localDate: "${localDate}".`);
  }
  const maxDay = daysInYearMonth(year, month);
  if (day < 1 || day > maxDay) {
    throw new RangeError(`Invalid day in localDate: "${localDate}".`);
  }
  return { year, month, day };
}

function formatYearMonth(year: number, month: number): MonthKey {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

function formatYearMonthDay(year: number, month: number, day: number): LocalDate {
  return `${formatYearMonth(year, month)}-${String(day).padStart(2, '0')}`;
}

function daysInYearMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

function localDateToUtcEpochDay(localDate: LocalDate): number {
  const { year, month, day } = parseLocalDateParts(localDate);
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

function utcEpochDayToLocalDate(epochDay: number): LocalDate {
  const d = new Date(epochDay * MS_PER_DAY);
  return formatYearMonthDay(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function monthKeyToIndex(monthKey: MonthKey): number {
  const { year, month } = parseMonthParts(monthKey);
  return year * 12 + (month - 1);
}

function indexToMonthKey(index: number): MonthKey {
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  if (year < 0 || year > 9999) {
    throw new RangeError('Month index out of supported YYYY-MM bounds.');
  }
  return formatYearMonth(year, month);
}

export function isValidTimeZone(timeZone: string): boolean {
  if (timeZone.trim().length === 0) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function isValidMonthKey(value: string): boolean {
  try {
    parseMonthParts(value);
    return true;
  } catch {
    return false;
  }
}

export function isValidLocalDate(value: string): boolean {
  try {
    parseLocalDateParts(value);
    return true;
  } catch {
    return false;
  }
}

export function utcToLocalDate(
  utc: string | number | Date,
  timeZone: string = DEFAULT_TIMEZONE,
): LocalDate {
  const date = toValidDate(utc);
  const parts = getDatePartsFormatter(timeZone).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  if (!year || !month || !day) {
    throw new RangeError(`Unable to format date in timezone "${timeZone}".`);
  }
  return `${year.padStart(4, '0')}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

export function utcToLocalMonthKey(
  utc: string | number | Date,
  timeZone: string = DEFAULT_TIMEZONE,
): MonthKey {
  return utcToLocalDate(utc, timeZone).slice(0, 7);
}

export function utcToLocalTimeHHMM(
  utc: string | number | Date,
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  const date = toValidDate(utc);
  const parts = getTimePartsFormatter(timeZone).formatToParts(date);
  const hour = parts.find((p) => p.type === 'hour')?.value;
  const minute = parts.find((p) => p.type === 'minute')?.value;
  if (!hour || !minute) {
    throw new RangeError(`Unable to format time in timezone "${timeZone}".`);
  }
  const normalizedHour = hour === '24' ? '00' : hour;
  return `${normalizedHour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
}

export function daysInMonth(monthKey: MonthKey): number {
  const { year, month } = parseMonthParts(monthKey);
  return daysInYearMonth(year, month);
}

export function clampDayToMonth(monthKey: MonthKey, dueDay: number): LocalDate {
  const { year, month } = parseMonthParts(monthKey);
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
    throw new RangeError(`dueDay must be an integer between 1 and 31 (got ${String(dueDay)}).`);
  }
  const clamped = Math.min(dueDay, daysInYearMonth(year, month));
  return formatYearMonthDay(year, month, clamped);
}

/**
 * Returns inclusive remaining days in `monthKey` relative to `todayLocalDate`,
 * always floored at `>= 1`. Past months return `1`; future months return `daysInMonth`.
 */
export function remainingDaysInMonth(monthKey: MonthKey, todayLocalDate: LocalDate): number {
  const { year, month } = parseMonthParts(monthKey);
  const today = parseLocalDateParts(todayLocalDate);
  const totalDays = daysInYearMonth(year, month);
  const todayMonthKey = formatYearMonth(today.year, today.month);
  const cmp = compareMonthKeys(todayMonthKey, monthKey);
  if (cmp < 0) {
    return totalDays;
  }
  if (cmp > 0) {
    return 1;
  }
  return Math.max(1, totalDays - today.day + 1);
}

export function addDaysToLocalDate(localDate: LocalDate, days: number): LocalDate {
  if (!Number.isSafeInteger(days)) {
    throw new RangeError('days offset must be a safe integer.');
  }
  return utcEpochDayToLocalDate(localDateToUtcEpochDay(localDate) + days);
}

/**
 * Signed whole-day difference `targetDate - fromDate` in calendar days.
 */
export function diffDaysLocal(targetDate: LocalDate, fromDate: LocalDate): number {
  return localDateToUtcEpochDay(targetDate) - localDateToUtcEpochDay(fromDate);
}

export function compareMonthKeys(a: MonthKey, b: MonthKey): number {
  return monthKeyToIndex(a) - monthKeyToIndex(b);
}

export function addMonths(monthKey: MonthKey, delta: number): MonthKey {
  if (!Number.isSafeInteger(delta)) {
    throw new RangeError('month delta must be a safe integer.');
  }
  return indexToMonthKey(monthKeyToIndex(monthKey) + delta);
}

export function prevMonth(monthKey: MonthKey): MonthKey {
  return addMonths(monthKey, -1);
}

export function nextMonth(monthKey: MonthKey): MonthKey {
  return addMonths(monthKey, 1);
}

export function enumerateMonths(startMonthKey: MonthKey, endMonthKey: MonthKey): MonthKey[] {
  const start = monthKeyToIndex(startMonthKey);
  const end = monthKeyToIndex(endMonthKey);
  if (start > end) {
    return [];
  }
  const result: MonthKey[] = [];
  for (let i = start; i <= end; i += 1) {
    result.push(indexToMonthKey(i));
  }
  return result;
}

export function enumerateCompletedMonths(
  startMonthKey: MonthKey,
  currentMonthKey: MonthKey,
): MonthKey[] {
  const start = monthKeyToIndex(startMonthKey);
  const current = monthKeyToIndex(currentMonthKey);
  if (start >= current) {
    return [];
  }
  return enumerateMonths(startMonthKey, prevMonth(currentMonthKey));
}

export function getLastCompletedMonths(
  currentMonthKey: MonthKey,
  count: number,
  earliestMonthKey?: MonthKey,
): MonthKey[] {
  if (!Number.isInteger(count) || count <= 0) {
    return [];
  }
  const endIdx = monthKeyToIndex(currentMonthKey) - 1;
  let startIdx = endIdx - count + 1;
  if (earliestMonthKey !== undefined) {
    const earliestIdx = monthKeyToIndex(earliestMonthKey);
    if (earliestIdx > endIdx) {
      return [];
    }
    startIdx = Math.max(startIdx, earliestIdx);
  }
  return enumerateMonths(indexToMonthKey(startIdx), indexToMonthKey(endIdx));
}

/**
 * Returns ISO-8601 week identifier `YYYY-Www` for display/reference.
 */
export function getIsoWeekKey(localDate: LocalDate): string {
  const { year, month, day } = parseLocalDateParts(localDate);
  const date = new Date(Date.UTC(year, month - 1, day));
  const isoDay = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
  date.setUTCDate(date.getUTCDate() + 4 - isoDay);
  const isoYear = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((date.getTime() - yearStart.getTime()) / MS_PER_DAY + 1) / 7);
  return `${String(isoYear).padStart(4, '0')}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * Derives a deterministic recurring cycleKey for a scheduled occurrence date.
 * - `weekly`: anchored scheduled local date `YYYY-MM-DD` (never `YYYY-MM`).
 * - `monthly`: `YYYY-MM`
 * - `quarterly`: `YYYY-Q[1-4]`
 * - `yearly`: `YYYY`
 */
export function getRecurringCycleKey(
  frequency: RecurringFrequency,
  scheduledDate: LocalDate,
): string {
  const { year, month } = parseLocalDateParts(scheduledDate);
  switch (frequency) {
    case 'weekly':
      return scheduledDate;
    case 'monthly':
      return formatYearMonth(year, month);
    case 'quarterly': {
      const quarter = Math.floor((month - 1) / 3) + 1;
      return `${String(year).padStart(4, '0')}-Q${String(quarter)}`;
    }
    case 'yearly':
      return String(year).padStart(4, '0');
  }
}

export interface RecurringScheduleInput {
  frequency: RecurringFrequency;
  dueDay: number;
  anchorDate: LocalDate;
}

/**
 * Lists all deterministic `{ cycleKey, scheduledDate }` occurrences falling in `monthKey`
 * for a recurring rule anchored at `anchorDate` (with due-day month-end clamping and
 * due-month gating for quarterly/yearly rules).
 */
export function listScheduledDatesInMonth(
  rule: RecurringScheduleInput,
  monthKey: MonthKey,
): ScheduledOccurrenceDate[] {
  const anchorParts = parseLocalDateParts(rule.anchorDate);
  const anchorMonthKey = formatYearMonth(anchorParts.year, anchorParts.month);
  const anchorIdx = monthKeyToIndex(anchorMonthKey);
  const targetIdx = monthKeyToIndex(monthKey);

  if (targetIdx < anchorIdx) {
    return [];
  }

  if (rule.frequency === 'weekly') {
    const anchorEpochDay = localDateToUtcEpochDay(rule.anchorDate);
    const monthStart = localDateToUtcEpochDay(`${monthKey}-01`);
    const monthEnd = monthStart + daysInMonth(monthKey) - 1;
    const firstStep =
      monthStart <= anchorEpochDay ? 0 : Math.ceil((monthStart - anchorEpochDay) / 7);
    const occurrences: ScheduledOccurrenceDate[] = [];
    for (let day = anchorEpochDay + firstStep * 7; day <= monthEnd; day += 7) {
      const scheduledDate = utcEpochDayToLocalDate(day);
      occurrences.push({
        cycleKey: getRecurringCycleKey('weekly', scheduledDate),
        scheduledDate,
      });
    }
    return occurrences;
  }

  if (rule.frequency === 'monthly') {
    const scheduledDate = clampDayToMonth(monthKey, rule.dueDay);
    return [{ cycleKey: getRecurringCycleKey('monthly', scheduledDate), scheduledDate }];
  }

  if (rule.frequency === 'quarterly') {
    if ((targetIdx - anchorIdx) % 3 !== 0) {
      return [];
    }
    const scheduledDate = clampDayToMonth(monthKey, rule.dueDay);
    return [{ cycleKey: getRecurringCycleKey('quarterly', scheduledDate), scheduledDate }];
  }

  // yearly
  if ((targetIdx - anchorIdx) % 12 !== 0) {
    return [];
  }
  const scheduledDate = clampDayToMonth(monthKey, rule.dueDay);
  return [{ cycleKey: getRecurringCycleKey('yearly', scheduledDate), scheduledDate }];
}

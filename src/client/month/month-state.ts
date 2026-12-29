import { DEFAULT_TIMEZONE } from '../../shared/constants';
import {
  isValidMonthKey,
  nextMonth,
  prevMonth,
  utcToLocalMonthKey,
  type MonthKey,
} from '../../shared/calendar';

export const MONTH_QUERY_PARAM = 'month' as const;

const MONTH_LABEL_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export function getCurrentMonthKey(
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): MonthKey {
  return utcToLocalMonthKey(now, timeZone);
}

export function resolveInitialMonthKey(
  search: string,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE,
): MonthKey {
  const params = new URLSearchParams(search);
  const raw = params.get(MONTH_QUERY_PARAM);
  if (raw !== null && isValidMonthKey(raw)) {
    return raw;
  }
  return getCurrentMonthKey(now, timeZone);
}

export function stepMonthKey(current: MonthKey, delta: -1 | 1): MonthKey {
  return delta < 0 ? prevMonth(current) : nextMonth(current);
}

/**
 * Formats canonical `YYYY-MM` anchored at UTC noon so browser timezone never shifts
 * the displayed month across year boundaries (e.g., `2026-12` -> `Dec 2026`).
 */
export function formatMonthLabel(monthKey: MonthKey): string {
  if (!isValidMonthKey(monthKey)) {
    return monthKey;
  }
  const [yearStr, monthStr] = monthKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const anchor = new Date(Date.UTC(year, month - 1, 1, 12, 0, 0));
  return MONTH_LABEL_FORMATTER.format(anchor);
}

export function applyMonthToSearch(search: string, monthKey: MonthKey): string {
  const params = new URLSearchParams(search);
  params.set(MONTH_QUERY_PARAM, monthKey);
  const next = params.toString();
  return next.length > 0 ? `?${next}` : '';
}

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEFAULT_TIMEZONE } from '../../shared/constants';
import { isValidMonthKey, type MonthKey } from '../../shared/calendar';
import { MonthContext, type MonthContextValue } from './month-context';
import {
  applyMonthToSearch,
  formatMonthLabel,
  getCurrentMonthKey,
  resolveInitialMonthKey,
  stepMonthKey,
} from './month-state';

function syncMonthUrl(monthKey: MonthKey): void {
  const nextSearch = applyMonthToSearch(window.location.search, monthKey);
  const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (nextUrl !== currentUrl) {
    window.history.replaceState(window.history.state, '', nextUrl);
  }
}

export function MonthProvider({
  timeZone = DEFAULT_TIMEZONE,
  children,
}: {
  timeZone?: string;
  children: ReactNode;
}) {
  const currentMonthKey = getCurrentMonthKey(new Date(), timeZone);
  const [monthKey, setMonthKeyState] = useState<MonthKey>(() =>
    resolveInitialMonthKey(window.location.search, new Date(), timeZone),
  );

  useEffect(() => {
    const onPopState = () => {
      setMonthKeyState(resolveInitialMonthKey(window.location.search, new Date(), timeZone));
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, [timeZone]);

  const setMonthKey = useCallback((next: MonthKey) => {
    if (!isValidMonthKey(next)) {
      return;
    }
    setMonthKeyState(next);
    syncMonthUrl(next);
  }, []);

  const goPrevMonth = useCallback(() => {
    setMonthKeyState((current) => {
      const next = stepMonthKey(current, -1);
      syncMonthUrl(next);
      return next;
    });
  }, []);

  const goNextMonth = useCallback(() => {
    setMonthKeyState((current) => {
      const next = stepMonthKey(current, 1);
      syncMonthUrl(next);
      return next;
    });
  }, []);

  const goToCurrentMonth = useCallback(() => {
    const target = getCurrentMonthKey(new Date(), timeZone);
    setMonthKeyState(target);
    syncMonthUrl(target);
  }, [timeZone]);

  const monthLabel = useMemo(() => formatMonthLabel(monthKey), [monthKey]);

  const value = useMemo<MonthContextValue>(
    () => ({
      state: {
        monthKey,
        monthLabel,
        isCurrentMonth: monthKey === currentMonthKey,
      },
      actions: {
        goPrevMonth,
        goNextMonth,
        setMonthKey,
        goToCurrentMonth,
      },
      meta: {
        timeZone,
        currentMonthKey,
      },
    }),
    [
      monthKey,
      monthLabel,
      currentMonthKey,
      goPrevMonth,
      goNextMonth,
      setMonthKey,
      goToCurrentMonth,
      timeZone,
    ],
  );

  return <MonthContext value={value}>{children}</MonthContext>;
}

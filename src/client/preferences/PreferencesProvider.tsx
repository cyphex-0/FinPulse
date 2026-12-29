import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { utcToLocalDate, utcToLocalTimeHHMM } from '../../shared/calendar';
import {
  APP_PREFERENCES_SINGLETON_ID,
  DEFAULT_CURRENCY_SYMBOL,
  DEFAULT_TIMEZONE,
} from '../../shared/constants';
import { getAppDb } from '../storage/local-state';
import { useTheme } from '../theme/theme-context';
import {
  DEFAULT_FORMAT_OPTIONS,
  PreferencesContext,
  type PreferencesContextValue,
} from './preferences-context';

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const db = getAppDb();
  const {
    actions: { setPreference: setThemePreference },
  } = useTheme();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    let timerId: number | null = null;
    const scheduleNextMinute = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      if (document.visibilityState !== 'visible') {
        return;
      }
      const now = Date.now();
      const delayMs = 60_000 - (now % 60_000) + 50;
      timerId = window.setTimeout(() => {
        setNowMs(Date.now());
        scheduleNextMinute();
      }, delayMs);
    };
    const refreshClock = () => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
        scheduleNextMinute();
      } else if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    };
    scheduleNextMinute();
    document.addEventListener('visibilitychange', refreshClock);
    window.addEventListener('focus', refreshClock);
    return () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      document.removeEventListener('visibilitychange', refreshClock);
      window.removeEventListener('focus', refreshClock);
    };
  }, []);

  const rawPrefs = useLiveQuery(() => db.appPreferences.get(APP_PREFERENCES_SINGLETON_ID), [db]);
  const preferences = rawPrefs !== undefined && rawPrefs.deletedAt === null ? rawPrefs : null;

  // Sync theme strictly when synced `appPreferences` updates (never clobbering Phase 2 local
  // theme choice before onboarding creates the singleton record).
  const lastAppliedThemeRef = useRef<string | null>(null);
  useEffect(() => {
    if (preferences === null) {
      return;
    }
    if (lastAppliedThemeRef.current === preferences.theme) {
      return;
    }
    lastAppliedThemeRef.current = preferences.theme;
    setThemePreference(preferences.theme);
  }, [preferences, setThemePreference]);

  const value = useMemo<PreferencesContextValue>(() => {
    const timeZone = preferences?.timezone ?? DEFAULT_TIMEZONE;
    const formatOptions =
      preferences !== null
        ? {
            symbol: preferences.currencySymbol || DEFAULT_CURRENCY_SYMBOL,
            grouping: preferences.groupingMode,
            hideWholeDecimals: preferences.hideWholeDecimals,
          }
        : DEFAULT_FORMAT_OPTIONS;

    return {
      preferences,
      hasSyncedPreferences: preferences !== null,
      formatOptions,
      timeZone,
      nowMs,
      todayLocalDate: utcToLocalDate(nowMs, timeZone),
      localTimeHHMM: utcToLocalTimeHHMM(nowMs, timeZone),
    };
  }, [preferences, nowMs]);

  return <PreferencesContext value={value}>{children}</PreferencesContext>;
}

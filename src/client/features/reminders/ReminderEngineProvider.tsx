import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LocalDate } from '../../../shared/calendar';
import { useAccountingSnapshot } from '../../hooks/useFinPulseData';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { ReminderEngineContext, type ReminderEngineContextValue } from './reminder-context';
import { evaluateInAppReminders, type ReminderBackupStatus } from './reminder-engine';
import { dismissReminderForDay, readActiveReminderDismissals } from './reminder-storage';

export function ReminderEngineProvider({ children }: { children: ReactNode }) {
  const { preferences, todayLocalDate, localTimeHHMM, nowMs } = usePreferences();
  const { data: snapshot, isLoaded: snapshotLoaded } = useAccountingSnapshot();
  const [dismissals, setDismissals] = useState<Record<string, LocalDate>>({});
  const [dismissalsLoadedDate, setDismissalsLoadedDate] = useState<LocalDate | null>(null);
  const [backupStatus, setBackupStatus] = useState<ReminderBackupStatus | null>(null);

  // Reload & auto-prune device-local dismissals whenever `todayLocalDate` advances past midnight.
  useEffect(() => {
    let active = true;
    void readActiveReminderDismissals(getAppDb(), todayLocalDate).then((loaded) => {
      if (active) {
        setDismissals(loaded);
        setDismissalsLoadedDate(todayLocalDate);
      }
    });
    return () => {
      active = false;
    };
  }, [todayLocalDate]);

  const dismissBanner = useCallback(
    async (id: string) => {
      const updated = await dismissReminderForDay(getAppDb(), id, todayLocalDate);
      setDismissals(updated);
    },
    [todayLocalDate],
  );

  const setBackupReminderSource = useCallback((status: ReminderBackupStatus | null) => {
    setBackupStatus(status);
  }, []);

  const isLoaded = snapshotLoaded && dismissalsLoadedDate === todayLocalDate;

  const banners = useMemo(() => {
    if (!isLoaded) {
      return [];
    }
    return evaluateInAppReminders({
      snapshot,
      preferences,
      todayLocalDate,
      localTimeHHMM,
      nowMs,
      dismissals,
      backupStatus,
    });
  }, [
    isLoaded,
    snapshot,
    preferences,
    todayLocalDate,
    localTimeHHMM,
    nowMs,
    dismissals,
    backupStatus,
  ]);

  const value = useMemo<ReminderEngineContextValue>(
    () => ({
      state: { banners },
      actions: { dismissBanner, setBackupReminderSource },
      meta: { isLoaded, backupHookRegistered: backupStatus !== null },
    }),
    [banners, dismissBanner, setBackupReminderSource, isLoaded, backupStatus],
  );

  return <ReminderEngineContext value={value}>{children}</ReminderEngineContext>;
}

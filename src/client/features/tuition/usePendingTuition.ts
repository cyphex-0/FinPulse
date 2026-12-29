import { useMemo } from 'react';
import { useAccountingSnapshot } from '../../hooks/useFinPulseData';
import { useMonth } from '../../month/month-context';
import { usePreferences } from '../../preferences/preferences-context';
import { computePendingTuitionItems, type PendingTuitionSummary } from './tuition-service';

export interface UsePendingTuitionResult extends PendingTuitionSummary {
  isLoaded: boolean;
}

/**
 * Exported reactive pending-tuition query hook for Phase 8 (Review Ritual &
 * In-App Smart Reminders) and Phase 9 (Home Upcoming Bills & Tuition Strip).
 */
export function usePendingTuition(monthKeyOverride?: string): UsePendingTuitionResult {
  const {
    state: { monthKey: activeMonthKey },
  } = useMonth();
  const { todayLocalDate } = usePreferences();
  const { data: snapshot, isLoaded } = useAccountingSnapshot();
  const monthKey = monthKeyOverride ?? activeMonthKey;

  const summary = useMemo(
    () => computePendingTuitionItems(snapshot, monthKey, todayLocalDate),
    [snapshot, monthKey, todayLocalDate],
  );

  return {
    ...summary,
    isLoaded,
  };
}

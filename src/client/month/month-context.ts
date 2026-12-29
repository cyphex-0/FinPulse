import { createContext, use } from 'react';
import type { MonthKey } from '../../shared/calendar';

export interface MonthContextValue {
  state: {
    monthKey: MonthKey;
    monthLabel: string;
    isCurrentMonth: boolean;
  };
  actions: {
    goPrevMonth: () => void;
    goNextMonth: () => void;
    setMonthKey: (monthKey: MonthKey) => void;
    goToCurrentMonth: () => void;
  };
  meta: {
    timeZone: string;
    currentMonthKey: MonthKey;
  };
}

export const MonthContext = createContext<MonthContextValue | null>(null);

export function useMonth(): MonthContextValue {
  const ctx = use(MonthContext);
  if (ctx === null) {
    throw new Error('useMonth must be used within MonthProvider.');
  }
  return ctx;
}

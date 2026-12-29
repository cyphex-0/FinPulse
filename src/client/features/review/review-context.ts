import { createContext, use } from 'react';
import type { MonthKey } from '../../../shared/calendar';

export interface ReviewRitualContextValue {
  state: {
    openMonthKey: MonthKey | null;
    shouldShowCard: boolean;
  };
  actions: {
    openReview: (monthKey?: MonthKey) => void;
    closeReview: () => void;
    dismissCard: (monthKey?: MonthKey) => Promise<void>;
  };
}

export const ReviewRitualContext = createContext<ReviewRitualContextValue | null>(null);

export function useReviewRitual(): ReviewRitualContextValue {
  const ctx = use(ReviewRitualContext);
  if (ctx === null) {
    throw new Error('useReviewRitual must be used within ReviewRitualProvider.');
  }
  return ctx;
}

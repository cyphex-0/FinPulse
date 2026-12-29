import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { compareMonthKeys, type MonthKey } from '../../../shared/calendar';
import { useMonthlyGoal, useTransactions, useWallets } from '../../hooks/useFinPulseData';
import { useMonth } from '../../month/month-context';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { ReviewRitualContext, type ReviewRitualContextValue } from './review-context';
import { dismissReviewRitualForMonth, shouldShowReviewRitualCard } from './review-service';
import { ReviewRitualWizard } from './ReviewRitualWizard';

export function ReviewRitualProvider({
  onOpenGoals,
  children,
}: {
  onOpenGoals?: () => void;
  children: ReactNode;
}) {
  const {
    state: { monthKey: viewedMonthKey },
  } = useMonth();
  const { preferences, todayLocalDate } = usePreferences();
  const { data: wallets } = useWallets();
  const { data: transactions } = useTransactions();
  const currentMonthKey = todayLocalDate.slice(0, 7);
  const { data: currentGoal } = useMonthlyGoal(currentMonthKey);
  const [openMonthKey, setOpenMonthKey] = useState<MonthKey | null>(null);

  const earliestMonthKey = useMemo(() => {
    let earliest: MonthKey | null = null;
    const consider = (m: MonthKey) => {
      if (earliest === null || compareMonthKeys(m, earliest) < 0) {
        earliest = m;
      }
    };
    for (const w of wallets) consider(w.openingEffectiveDate.slice(0, 7));
    for (const tx of transactions) consider(tx.date.slice(0, 7));
    return earliest;
  }, [wallets, transactions]);

  const shouldShowCard = shouldShowReviewRitualCard({
    currentMonthKey,
    viewedMonthKey,
    hasWallets: wallets.length > 0,
    earliestMonthKey,
    goal: currentGoal,
    dismissedReviewMonths: preferences?.dismissedReviewMonths ?? [],
  });

  const openReview = useCallback(
    (targetMonthKey?: MonthKey) => {
      setOpenMonthKey(targetMonthKey ?? viewedMonthKey);
    },
    [viewedMonthKey],
  );

  const closeReview = useCallback(() => {
    setOpenMonthKey(null);
  }, []);

  const dismissCard = useCallback(
    async (targetMonthKey?: MonthKey) => {
      await dismissReviewRitualForMonth(
        getDefaultSyncOutbox(),
        getAppDb(),
        targetMonthKey ?? currentMonthKey,
      );
    },
    [currentMonthKey],
  );

  const value = useMemo<ReviewRitualContextValue>(
    () => ({
      state: { openMonthKey, shouldShowCard },
      actions: { openReview, closeReview, dismissCard },
    }),
    [openMonthKey, shouldShowCard, openReview, closeReview, dismissCard],
  );

  return (
    <ReviewRitualContext value={value}>
      {children}
      {openMonthKey !== null ? (
        <ReviewRitualWizard
          key={openMonthKey}
          monthKey={openMonthKey}
          {...(onOpenGoals !== undefined ? { onOpenGoals } : {})}
          onClose={closeReview}
        />
      ) : null}
    </ReviewRitualContext>
  );
}

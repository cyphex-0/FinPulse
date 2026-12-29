import { useCallback, useMemo, useState } from 'react';
import {
  BENTO_CARD,
  BENTO_DIVIDER_TOP,
  BENTO_HEADING,
  BENTO_LOWER_GRID,
  BENTO_PULSE_GRID,
  BENTO_STACK,
} from '../../components/bento-tokens';
import { PlusIcon } from '../../components/Icons';
import {
  useAccountingSnapshot,
  useCategories,
  useQuickTemplates,
  useTransactions,
  useTransactionSplits,
  useWallets,
} from '../../hooks/useFinPulseData';
import { useMonth } from '../../month/month-context';
import { usePreferences } from '../../preferences/preferences-context';
import { GoalAlertCard } from '../goals/GoalAlertCard';
import { useIncomeDrawer } from '../income/income-context';
import { UpcomingBillsTuitionStrip } from '../recurring/UpcomingBillsTuitionStrip';
import { ReminderBannerContainer } from '../reminders/ReminderBannerContainer';
import { ReviewRitualCard } from '../review/ReviewRitualCard';
import { PinnedSubCategoryTiles } from '../transactions/PinnedSubCategoryTiles';
import { useQuickAdd } from '../transactions/quick-add-context';
import { QuickTemplatesStrip } from '../transactions/QuickTemplatesStrip';
import { useTransferDrawer } from '../transfers/transfer-context';
import { buildHomeDashboardViewModel } from './dashboard-view-model';
import { HeroBreakdownDrawer } from './HeroBreakdownDrawer';
import { HeroCard } from './HeroCard';
import { MonthlySavingsCard } from './MonthlySavingsCard';

const homeLoadingSkeleton = (
  <div role="status" aria-live="polite" className="space-y-4">
    <span className="sr-only">Loading dashboard…</span>
    <div className="h-44 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <div className="h-44 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
      <div className="h-44 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
    </div>
  </div>
);

export interface HomeDashboardViewProps {
  onOpenCategories: () => void;
  onOpenGoals: () => void;
  onOpenRecurring: () => void;
  onOpenTuition: () => void;
  onOpenReminders: () => void;
  onOpenWallets: () => void;
  onOpenSavings: () => void;
}

export function HomeDashboardView({
  onOpenCategories,
  onOpenGoals,
  onOpenRecurring,
  onOpenTuition,
  onOpenReminders,
  onOpenWallets,
  onOpenSavings,
}: HomeDashboardViewProps) {
  const {
    state: { monthKey, monthLabel },
  } = useMonth();
  const { preferences, todayLocalDate } = usePreferences();
  const { data: snapshot, isLoaded: snapshotLoaded } = useAccountingSnapshot();
  const { data: wallets } = useWallets();
  const { data: categories } = useCategories();
  const { data: transactions } = useTransactions();
  const { data: splits } = useTransactionSplits();
  const { data: templates } = useQuickTemplates();

  const {
    actions: { openNewExpense },
  } = useQuickAdd();
  const {
    actions: { openNewIncome },
  } = useIncomeDrawer();
  const { openNewTransfer } = useTransferDrawer();

  const [breakdownOpen, setBreakdownOpen] = useState(false);

  const vm = useMemo(
    () => buildHomeDashboardViewModel(snapshot, monthKey, todayLocalDate),
    [snapshot, monthKey, todayLocalDate],
  );

  const tagSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const tx of transactions) {
      for (const tag of tx.tags) set.add(tag);
    }
    for (const sp of splits) {
      for (const tag of sp.tags) set.add(tag);
    }
    return [...set].sort();
  }, [transactions, splits]);

  const handleOpenBreakdown = useCallback(() => {
    setBreakdownOpen(true);
  }, []);
  const handleAddMoney = useCallback(() => {
    openNewIncome();
  }, [openNewIncome]);
  const handleTransfer = useCallback(() => {
    openNewTransfer();
  }, [openNewTransfer]);

  const showAllTimeSavings = preferences?.showAllTimeSavingsOnHome ?? false;

  return (
    <section className={BENTO_STACK}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">Home</h1>
          <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
            {monthLabel} overview, daily quick-add, and upcoming items.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            openNewExpense();
          }}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
        >
          <PlusIcon className="h-4 w-4" />
          <span>New Expense</span>
        </button>
      </div>

      {/* Top conditional reminders & Month-Start Review Ritual */}
      <ReminderBannerContainer onOpenBackupSettings={onOpenReminders} />
      <ReviewRitualCard />

      {!snapshotLoaded ? (
        homeLoadingSkeleton
      ) : (
        <>
          <HeroCard
            monthLabel={monthLabel}
            hero={vm.hero}
            walletPills={vm.walletPills}
            onOpenBreakdown={handleOpenBreakdown}
            onAddMoney={handleAddMoney}
            onTransfer={handleTransfer}
            onOpenWallets={onOpenWallets}
          />

          {/* Monthly Pulse Row (2-column on Tablet & Desktop) */}
          <div className={BENTO_PULSE_GRID}>
            <MonthlySavingsCard
              monthLabel={monthLabel}
              savings={vm.pulseSavings}
              showAllTimeSavings={showAllTimeSavings}
              onOpenSavingsCenter={onOpenSavings}
            />
            <GoalAlertCard onManageGoals={onOpenGoals} className="h-full" />
          </div>

          {/* Lower Bento: Quick-Add (8 cols) + Upcoming Bills & Tuition (4 cols) */}
          <div className={BENTO_LOWER_GRID}>
            <div className={`${BENTO_CARD} space-y-5 lg:col-span-8`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className={BENTO_HEADING}>Today’s Quick-Add</h2>
                <span className="hidden text-xs text-[var(--text-muted)] sm:inline">
                  Shortcuts:{' '}
                  <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-panel)] px-1 py-0.5 font-sans text-[11px] font-medium text-[var(--text-primary)]">
                    N
                  </kbd>{' '}
                  expense ·{' '}
                  <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-panel)] px-1 py-0.5 font-sans text-[11px] font-medium text-[var(--text-primary)]">
                    I
                  </kbd>{' '}
                  income ·{' '}
                  <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-panel)] px-1 py-0.5 font-sans text-[11px] font-medium text-[var(--text-primary)]">
                    T
                  </kbd>{' '}
                  transfer ·{' '}
                  <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-panel)] px-1 py-0.5 font-sans text-[11px] font-medium text-[var(--text-primary)]">
                    /
                  </kbd>{' '}
                  search
                </span>
              </div>

              <PinnedSubCategoryTiles
                categories={categories}
                wallets={wallets}
                transactions={transactions}
                splits={splits}
                columns="two_column"
                onManageCategories={onOpenCategories}
              />

              <div className={BENTO_DIVIDER_TOP}>
                <QuickTemplatesStrip
                  templates={templates}
                  wallets={wallets}
                  categories={categories}
                  tagSuggestions={tagSuggestions}
                />
              </div>
            </div>

            <div className="min-w-0 lg:col-span-4">
              <UpcomingBillsTuitionStrip
                onManageRecurring={onOpenRecurring}
                onOpenTuition={onOpenTuition}
              />
            </div>
          </div>

          <HeroBreakdownDrawer
            open={breakdownOpen}
            breakdown={vm.breakdown}
            monthLabel={monthLabel}
            onClose={() => {
              setBreakdownOpen(false);
            }}
            onOpenRecurring={onOpenRecurring}
          />
        </>
      )}
    </section>
  );
}

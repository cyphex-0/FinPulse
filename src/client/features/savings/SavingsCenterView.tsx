import { useCallback, useMemo } from 'react';
import { BENTO_PULSE_GRID, BENTO_STACK } from '../../components/bento-tokens';
import { useAccountingSnapshot, useSavingsGoals } from '../../hooks/useFinPulseData';
import { useMonth } from '../../month/month-context';
import { usePreferences } from '../../preferences/preferences-context';
import { useTransferDrawer } from '../transfers/transfer-context';
import { EmergencyRunwayCard } from './EmergencyRunwayCard';
import { buildSavingsCenterViewModel } from './savings-service';
import { SavingsLedgerSection } from './SavingsLedgerSection';
import { SinkingFundsSection } from './SinkingFundsSection';
import { WealthHeader } from './WealthHeader';
import { WithdrawalTransparencyCard } from './WithdrawalTransparencyCard';

const savingsLoadingSkeleton = (
  <div role="status" aria-live="polite" className="space-y-4">
    <span className="sr-only">Loading savings center…</span>
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <div className="h-28 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
      <div className="h-28 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
      <div className="h-28 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
    </div>
    <div className="h-52 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" />
  </div>
);

export interface SavingsCenterViewProps {
  onOpenGoals?: () => void;
}

export function SavingsCenterView({ onOpenGoals }: SavingsCenterViewProps) {
  const {
    state: { monthKey, monthLabel },
  } = useMonth();
  const { todayLocalDate } = usePreferences();
  const { data: snapshot, isLoaded } = useAccountingSnapshot();
  const { data: allGoals } = useSavingsGoals();
  const { openNewTransfer } = useTransferDrawer();

  const vm = useMemo(
    () => buildSavingsCenterViewModel(snapshot, monthKey, todayLocalDate),
    [snapshot, monthKey, todayLocalDate],
  );

  const canTransfer = useMemo(
    () => snapshot.wallets.filter((w) => w.deletedAt === null && !w.isArchived).length >= 2,
    [snapshot.wallets],
  );

  const handleTransfer = useCallback(() => {
    openNewTransfer();
  }, [openNewTransfer]);

  if (!isLoaded) {
    return savingsLoadingSkeleton;
  }

  return (
    <div className={BENTO_STACK}>
      <WealthHeader wealth={vm.wealth} conservation={vm.conservation} />

      <div className={BENTO_PULSE_GRID}>
        <WithdrawalTransparencyCard
          monthLabel={monthLabel}
          transparency={vm.transparency}
          canTransfer={canTransfer}
          onTransfer={handleTransfer}
          {...(onOpenGoals !== undefined ? { onOpenGoals } : {})}
        />
        <EmergencyRunwayCard runway={vm.runway} />
      </div>

      <SinkingFundsSection sinkingFunds={vm.sinkingFunds} allGoals={allGoals} />

      <SavingsLedgerSection rowsDesc={vm.savingsLedgerDesc} activeMonthKey={monthKey} />
    </div>
  );
}

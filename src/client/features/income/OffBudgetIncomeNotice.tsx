import type { Wallet } from '../../../shared/schema';
import { InfoIcon } from '../../components/Icons';

/**
 * Concise inline helper note shown whenever an Income or Tuition deposit targets
 * an Off-Budget Savings or Investment wallet (clarify.md: answer what changes
 * and what stays untouched in one calm sentence).
 */
export function OffBudgetIncomeNotice({ wallet }: { wallet: Wallet | undefined }) {
  if (wallet === undefined || wallet.isOnBudget) {
    return null;
  }
  const containerLabel = wallet.containerType === 'investment' ? 'Investments' : 'Liquid Savings';
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-start gap-2 rounded-lg border border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] px-3 py-2 text-xs leading-relaxed text-[var(--status-emerald-fg)]"
    >
      <InfoIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <p>
        Off-Budget deposit to <span className="font-semibold">{containerLabel}</span>: counts in{' '}
        <span className="font-semibold">Total Income</span> and{' '}
        <span className="font-semibold">This Month’s Savings</span> without changing On-Budget
        spendable cash.
      </p>
    </div>
  );
}

import { memo } from 'react';
import { BENTO_CARD_HERO, BENTO_META, BENTO_METRIC_HERO } from '../../components/bento-tokens';
import { EntityGlyph } from '../../components/EntityIcons';
import {
  ArrowLeftRightIcon,
  BanknoteIcon,
  ChevronRightIcon,
  InfoIcon,
} from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { usePrivacyMask } from '../../privacy/privacy-context';
import type { HomeHeroViewModel, HomeWalletPill } from './dashboard-view-model';

export interface HeroCardProps {
  monthLabel: string;
  hero: HomeHeroViewModel;
  walletPills: readonly HomeWalletPill[];
  onOpenBreakdown: () => void;
  onAddMoney: () => void;
  onTransfer: () => void;
  onOpenWallets: () => void;
}

export const HeroCard = memo(function HeroCard({
  monthLabel,
  hero,
  walletPills,
  onOpenBreakdown,
  onAddMoney,
  onTransfer,
  onOpenWallets,
}: HeroCardProps) {
  const {
    state: { isMasked },
  } = usePrivacyMask();

  const balanceTone =
    !isMasked && hero.onBudgetBalancePaisa < 0
      ? 'text-[var(--status-rose-fg)]'
      : 'text-[var(--text-primary)]';

  const safeToSpendTone =
    !isMasked && hero.isSafeToSpendNegative
      ? 'text-[var(--status-rose-fg)]'
      : 'text-[var(--text-primary)]';

  return (
    <section aria-labelledby="hero-balance-label" className={BENTO_CARD_HERO}>
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="hero-balance-label"
              className="text-xs font-medium text-[var(--text-secondary)]"
            >
              Available On-Budget Balance · {monthLabel}
            </h2>
          </div>

          <button
            type="button"
            aria-haspopup="dialog"
            onClick={onOpenBreakdown}
            className="group -mx-2 inline-flex max-w-full flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl px-2 py-1 text-left transition-colors hover:bg-[var(--surface-panel)]"
          >
            <MoneyAmount
              paisa={hero.onBudgetBalancePaisa}
              as="span"
              className={`${BENTO_METRIC_HERO} ${balanceTone}`}
            />
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition-colors group-hover:border-[var(--border-strong)] group-hover:text-[var(--text-primary)]">
              <InfoIcon className="h-3.5 w-3.5" />
              <span>Breakdown</span>
              <ChevronRightIcon className="h-3.5 w-3.5" />
            </span>
          </button>

          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p className="text-sm text-[var(--text-secondary)]">
              Safe to Spend:{' '}
              <MoneyAmount
                paisa={hero.safeToSpendPaisa}
                className={`font-semibold ${safeToSpendTone}`}
              />
            </p>
            {hero.reservedBillCount > 0 ? (
              <span className={BENTO_META}>
                (<MoneyAmount paisa={hero.unpaidReservedFixedBillsPaisa} /> reserved for{' '}
                {String(hero.reservedBillCount)} unpaid bill
                {hero.reservedBillCount === 1 ? '' : 's'})
              </span>
            ) : (
              <span className={BENTO_META}>No unpaid bills reserved this month</span>
            )}
          </div>

          {hero.overduePriorMonthBillCount > 0 ? (
            <p className="text-xs font-medium text-[var(--status-amber-fg)]">
              {String(hero.overduePriorMonthBillCount)} overdue prior-month bill
              {hero.overduePriorMonthBillCount === 1 ? '' : 's'} not deducted from Safe to Spend.
            </p>
          ) : null}

          {hero.offBudgetIncomePaisa > 0 ? (
            <p className={BENTO_META}>
              + <MoneyAmount paisa={hero.offBudgetIncomePaisa} className="font-medium" /> earned
              directly into Savings/Investments (see Breakdown)
            </p>
          ) : null}
        </div>

        {/* Direct thumb-friendly Hero CTAs */}
        <div className="grid shrink-0 grid-cols-2 gap-2.5 sm:flex sm:flex-wrap lg:flex-col lg:min-w-[176px]">
          <button
            type="button"
            onClick={onAddMoney}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <BanknoteIcon className="h-4 w-4 shrink-0" />
            <span>+ Add Money</span>
          </button>
          <button
            type="button"
            disabled={hero.activeWalletCount < 2}
            onClick={onTransfer}
            title={
              hero.activeWalletCount < 2
                ? 'Add at least 2 active wallets to transfer money'
                : 'Transfer between wallets (T)'
            }
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 text-sm font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ArrowLeftRightIcon className="h-4 w-4 shrink-0" />
            <span>Transfer</span>
          </button>
        </div>
      </div>

      {/* Scrollable On-Budget Wallet Pills */}
      <div className="mt-4 border-t border-[var(--border-subtle)] pt-3.5">
        {walletPills.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>No On-Budget wallets yet. Add cash or mobile wallets to start tracking.</span>
            <button
              type="button"
              onClick={onOpenWallets}
              className="font-semibold text-[var(--accent)] hover:underline"
            >
              Manage Wallets
            </button>
          </div>
        ) : (
          <ul
            aria-label={`On-Budget wallet balances for ${monthLabel}`}
            className="flex gap-2 overflow-x-auto pb-1"
          >
            {walletPills.map((pill) => (
              <li key={pill.walletId} className="shrink-0">
                <button
                  type="button"
                  onClick={onOpenWallets}
                  className={`inline-flex min-h-[40px] max-w-[16rem] items-center gap-2 rounded-full border px-3 py-1.5 text-xs transition-colors hover:bg-[var(--surface-hover)] ${
                    pill.isArchived
                      ? 'border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] text-[var(--text-muted)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-primary)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
                    style={{ backgroundColor: `${pill.color}20`, color: pill.color }}
                  >
                    <EntityGlyph icon={pill.icon} className="h-3 w-3" />
                  </span>
                  <span className="truncate font-medium">
                    {pill.name}
                    {pill.isArchived ? ' (Archived)' : ''}
                  </span>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">
                    :
                  </span>
                  <MoneyAmount
                    paisa={pill.balancePaisa}
                    className={`shrink-0 font-semibold ${
                      !isMasked && pill.balancePaisa < 0
                        ? 'text-[var(--status-rose-fg)]'
                        : 'text-[var(--text-primary)]'
                    }`}
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
});

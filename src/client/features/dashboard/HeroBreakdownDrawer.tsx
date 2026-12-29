import type { Paisa } from '../../../shared/money';
import { BENTO_SUBTLE_STRIP } from '../../components/bento-tokens';
import { DrawerFrame } from '../../components/DrawerFrame';
import { AlertTriangleIcon, InfoIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { usePrivacyMask } from '../../privacy/privacy-context';
import type { HeroBreakdownViewModel } from './dashboard-view-model';

interface BreakdownRowProps {
  operator: string;
  label: string;
  paisa: Paisa;
  note?: string;
  tone?: 'default' | 'emerald' | 'rose';
}

function BreakdownRow({ operator, label, paisa, note, tone = 'default' }: BreakdownRowProps) {
  const valueClass =
    tone === 'emerald'
      ? 'text-[var(--status-emerald-fg)]'
      : tone === 'rose'
        ? 'text-[var(--status-rose-fg)]'
        : 'text-[var(--text-primary)]';

  return (
    <div className="flex items-start justify-between gap-3 py-2">
      <div className="flex min-w-0 items-start gap-2">
        <span
          aria-hidden="true"
          className="mt-0.5 w-4 shrink-0 text-center text-xs font-semibold text-[var(--text-muted)]"
        >
          {operator}
        </span>
        <dt className="min-w-0 text-sm text-[var(--text-secondary)]">
          <span>{label}</span>
          {note !== undefined ? (
            <span className="mt-0.5 block text-[11px] font-normal text-[var(--text-muted)]">
              {note}
            </span>
          ) : null}
        </dt>
      </div>
      <dd className="shrink-0 text-right">
        <MoneyAmount paisa={paisa} className={`text-sm font-semibold ${valueClass}`} />
      </dd>
    </div>
  );
}

/**
 * Pure Formula 1 breakdown body (exported separately for deterministic SSR Privacy Mask tests).
 * Reconciles every term to exact paisa without leaking signs when Privacy Mask is active.
 */
export function HeroBreakdownContent({
  breakdown,
  monthLabel,
  onOpenRecurring,
}: {
  breakdown: HeroBreakdownViewModel;
  monthLabel: string;
  onOpenRecurring?: () => void;
}) {
  const {
    state: { isMasked },
  } = usePrivacyMask();

  const { lendingBreakdown } = breakdown;
  const hasLendingDetail =
    lendingBreakdown.receivableLoansGivenPaisa !== 0 ||
    lendingBreakdown.receivableRepaymentsReceivedPaisa !== 0 ||
    lendingBreakdown.payableBorrowingsReceivedPaisa !== 0 ||
    lendingBreakdown.payableRepaymentsPaidPaisa !== 0 ||
    lendingBreakdown.unlinkedDebtMovementOutflowPaisa !== 0;

  // Avoid leaking signed direction when Privacy Mask is active.
  const transfersOp = isMasked
    ? '±'
    : breakdown.netTransfersToOffBudgetPaisa < 0
      ? '+'
      : breakdown.netTransfersToOffBudgetPaisa > 0
        ? '−'
        : '−';
  const transfersMagnitude = isMasked
    ? breakdown.netTransfersToOffBudgetPaisa
    : Math.abs(breakdown.netTransfersToOffBudgetPaisa);
  const transfersLabel = isMasked
    ? 'Net Transfers (On ↔ Off-Budget)'
    : breakdown.netTransfersToOffBudgetPaisa < 0
      ? 'Net Transfers from Off-Budget'
      : 'Net Transfers to Off-Budget';

  const lendingOp = isMasked
    ? '±'
    : breakdown.netLendingOutflowPaisa < 0
      ? '+'
      : breakdown.netLendingOutflowPaisa > 0
        ? '−'
        : '−';
  const lendingMagnitude = isMasked
    ? breakdown.netLendingOutflowPaisa
    : Math.abs(breakdown.netLendingOutflowPaisa);
  const lendingLabel = isMasked
    ? 'Net Lending / Borrowing'
    : breakdown.netLendingOutflowPaisa < 0
      ? 'Net Lending Inflow'
      : 'Net Lending Outflow';

  const adjOp = isMasked ? '±' : breakdown.onBudgetBalanceAdjustmentsPaisa < 0 ? '−' : '+';
  const adjMagnitude = isMasked
    ? breakdown.onBudgetBalanceAdjustmentsPaisa
    : Math.abs(breakdown.onBudgetBalanceAdjustmentsPaisa);

  const hasDrift = breakdown.formulaReconciliationDeltaPaisa !== 0;
  const hasUnlinkedDebt = lendingBreakdown.unlinkedDebtMovementOutflowPaisa !== 0;

  return (
    <div className="space-y-4">
      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        Exact On-Budget Balance reconciliation for {monthLabel}. Internal On-Budget transfers never
        alter this total.
      </p>

      {hasDrift ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2.5 text-xs text-[var(--status-rose-fg)]"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            Reconciliation delta detected:{' '}
            <MoneyAmount
              paisa={breakdown.formulaReconciliationDeltaPaisa}
              className="font-semibold"
            />
            . Please check recent balance entries.
          </p>
        </div>
      ) : null}

      <dl className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4">
        <BreakdownRow
          operator="="
          label="Opening Rollover"
          paisa={breakdown.openingRolloverPaisa}
        />

        {breakdown.introducedOpeningBalancePaisa > 0 ? (
          <BreakdownRow
            operator="+"
            label="Added from New Wallets"
            note="Opening balances of On-Budget wallets introduced this month"
            paisa={breakdown.introducedOpeningBalancePaisa}
          />
        ) : null}

        <BreakdownRow
          operator="+"
          label="On-Budget Income"
          paisa={breakdown.onBudgetIncomePaisa}
          tone={isMasked ? 'default' : breakdown.onBudgetIncomePaisa > 0 ? 'emerald' : 'default'}
        />

        <BreakdownRow
          operator="−"
          label="On-Budget Expense"
          note="Includes On-Budget transfer fees"
          paisa={breakdown.onBudgetExpensePaisa}
          tone={isMasked ? 'default' : breakdown.onBudgetExpensePaisa > 0 ? 'rose' : 'default'}
        />

        <BreakdownRow
          operator={transfersOp}
          label={transfersLabel}
          note="Moves between On-Budget and Off-Budget Savings / Investments"
          paisa={transfersMagnitude}
        />

        <BreakdownRow
          operator={lendingOp}
          label={lendingLabel}
          note="Cashflow-isolated loans, repayments, and borrowings"
          paisa={lendingMagnitude}
        />

        <BreakdownRow
          operator={adjOp}
          label="On-Budget Balance Adjustments"
          note="Reconciliation deltas (excluded from Income, Expense & Limits)"
          paisa={adjMagnitude}
        />

        <div className="flex items-center justify-between gap-3 py-3">
          <dt className="text-sm font-semibold text-[var(--text-primary)]">
            Closing On-Budget Balance
          </dt>
          <dd>
            <MoneyAmount
              paisa={breakdown.closingOnBudgetBalancePaisa}
              className={`text-base font-semibold ${
                !isMasked && breakdown.closingOnBudgetBalancePaisa < 0
                  ? 'text-[var(--status-rose-fg)]'
                  : 'text-[var(--text-primary)]'
              }`}
            />
          </dd>
        </div>
      </dl>

      {breakdown.offBudgetIncomeFootnotePaisa > 0 ? (
        <div
          className="flex items-start gap-2 rounded-lg border border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] px-3.5 py-2.5 text-xs text-[var(--status-slate-fg)]"
          role="note"
        >
          <InfoIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <p className="leading-relaxed">
            +{' '}
            <MoneyAmount paisa={breakdown.offBudgetIncomeFootnotePaisa} className="font-semibold" />{' '}
            earned directly into Savings/Investments (included in Total Income &amp; Savings Rate,
            excluded from On-Budget cash).
          </p>
        </div>
      ) : null}

      {hasLendingDetail ? (
        <details className={BENTO_SUBTLE_STRIP}>
          <summary className="cursor-pointer text-xs font-semibold text-[var(--text-secondary)]">
            Lending &amp; Borrowing Sub-Breakdown
          </summary>
          <dl className="mt-2.5 space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Receivable loans given</dt>
              <dd>
                <MoneyAmount
                  paisa={lendingBreakdown.receivableLoansGivenPaisa}
                  className="font-medium text-[var(--text-primary)]"
                />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Receivable repayments received</dt>
              <dd>
                <MoneyAmount
                  paisa={lendingBreakdown.receivableRepaymentsReceivedPaisa}
                  className="font-medium text-[var(--text-primary)]"
                />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Payable borrowings received</dt>
              <dd>
                <MoneyAmount
                  paisa={lendingBreakdown.payableBorrowingsReceivedPaisa}
                  className="font-medium text-[var(--text-primary)]"
                />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[var(--text-muted)]">Payable repayments paid</dt>
              <dd>
                <MoneyAmount
                  paisa={lendingBreakdown.payableRepaymentsPaidPaisa}
                  className="font-medium text-[var(--text-primary)]"
                />
              </dd>
            </div>
            {hasUnlinkedDebt ? (
              <div className="flex items-center justify-between gap-2 rounded bg-[var(--status-amber-bg)] px-2 py-1 text-[var(--status-amber-fg)]">
                <dt>Unlinked debt movements (review)</dt>
                <dd>
                  <MoneyAmount
                    paisa={lendingBreakdown.unlinkedDebtMovementOutflowPaisa}
                    className="font-semibold"
                  />
                </dd>
              </div>
            ) : null}
          </dl>
        </details>
      ) : null}

      <div className={`${BENTO_SUBTLE_STRIP} space-y-2`}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">
            Safe to Spend Derivation
          </h3>
          {onOpenRecurring !== undefined && breakdown.reservedBillCount > 0 ? (
            <button
              type="button"
              onClick={onOpenRecurring}
              className="text-xs font-medium text-[var(--accent)] hover:underline"
            >
              View Bills
            </button>
          ) : null}
        </div>
        <dl className="space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-[var(--text-muted)]">On-Budget Balance</dt>
            <dd>
              <MoneyAmount
                paisa={breakdown.closingOnBudgetBalancePaisa}
                className="font-medium text-[var(--text-primary)]"
              />
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-[var(--text-muted)]">
              − Unpaid reserved fixed bills ({String(breakdown.reservedBillCount)})
            </dt>
            <dd>
              <MoneyAmount
                paisa={breakdown.unpaidReservedFixedBillsPaisa}
                className="font-medium text-[var(--text-primary)]"
              />
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-1.5">
            <dt className="font-semibold text-[var(--text-primary)]">Safe to Spend</dt>
            <dd>
              <MoneyAmount
                paisa={breakdown.safeToSpendPaisa}
                className={`text-sm font-semibold ${
                  !isMasked && breakdown.safeToSpendPaisa < 0
                    ? 'text-[var(--status-rose-fg)]'
                    : 'text-[var(--status-emerald-fg)]'
                }`}
              />
            </dd>
          </div>
        </dl>
        {breakdown.overduePriorMonthBillCount > 0 ? (
          <p className="text-[11px] text-[var(--status-amber-fg)]">
            {String(breakdown.overduePriorMonthBillCount)} overdue prior-month bill
            {breakdown.overduePriorMonthBillCount === 1 ? '' : 's'} excluded from Safe to Spend
            (review in Month-Start Ritual or Upcoming strip).
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function HeroBreakdownDrawer({
  open,
  breakdown,
  monthLabel,
  onClose,
  onOpenRecurring,
}: {
  open: boolean;
  breakdown: HeroBreakdownViewModel;
  monthLabel: string;
  onClose: () => void;
  onOpenRecurring?: () => void;
}) {
  return (
    <DrawerFrame
      open={open}
      onClose={onClose}
      title={`On-Budget Breakdown · ${monthLabel}`}
      description="Transparent Formula 1 ledger reconciliation"
      size="md"
    >
      <HeroBreakdownContent
        breakdown={breakdown}
        monthLabel={monthLabel}
        {...(onOpenRecurring !== undefined
          ? {
              onOpenRecurring: () => {
                onClose();
                onOpenRecurring();
              },
            }
          : {})}
      />
    </DrawerFrame>
  );
}

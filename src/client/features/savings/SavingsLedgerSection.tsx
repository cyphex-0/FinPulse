import { memo } from 'react';
import type { SavingsLedgerRow } from '../../../shared/accounting/types';
import type { MonthKey } from '../../../shared/calendar';
import { BENTO_CARD, BENTO_HEADING, BENTO_META } from '../../components/bento-tokens';
import { MoneyAmount } from '../../components/MoneyAmount';
import { formatMonthLabel } from '../../month/month-state';
import { usePrivacyMask } from '../../privacy/privacy-context';

export interface SavingsLedgerSectionProps {
  rowsDesc: readonly SavingsLedgerRow[];
  activeMonthKey: MonthKey;
}

function formatRate(ratePercent: number, totalIncomePaisa: number): string {
  if (totalIncomePaisa <= 0) {
    return '0%';
  }
  const rounded = Math.round(ratePercent * 10) / 10;
  return `${String(rounded)}%`;
}

/**
 * Month-by-Month Savings Ledger (newest month first).
 * Renders a semantic table on desktop and stacked responsive cards on mobile
 * so there is zero horizontal overflow at `390×844`.
 */
export const SavingsLedgerSection = memo(function SavingsLedgerSection({
  rowsDesc,
  activeMonthKey,
}: SavingsLedgerSectionProps) {
  const {
    state: { isMasked },
  } = usePrivacyMask();

  return (
    <section aria-labelledby="savings-ledger-title" className={`${BENTO_CARD} space-y-4`}>
      <div>
        <h2 id="savings-ledger-title" className={BENTO_HEADING}>
          Month-by-Month Savings Ledger
        </h2>
        <p className={`mt-0.5 ${BENTO_META}`}>
          Newest month first. Savings Rate divides Net Savings by Total Income (On-Budget + direct
          Off-Budget).
        </p>
      </div>

      {rowsDesc.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 py-5 text-center text-xs text-[var(--text-muted)]">
          No monthly savings history yet. Add an opening Savings wallet or transfer funds to begin
          tracking.
        </p>
      ) : (
        <>
          {/* Desktop semantic table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">
                Monthly saved, withdrawn, net savings, savings rate, and ending total wealth
              </caption>
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-left text-xs font-medium text-[var(--text-muted)]">
                  <th scope="col" className="py-2.5 pr-4">
                    Month
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    Saved
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    Withdrawn
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    Net Savings
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    Rate
                  </th>
                  <th scope="col" className="py-2.5 pl-3 text-right">
                    Ending Wealth
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {rowsDesc.map((row) => {
                  const isActive = row.monthKey === activeMonthKey;
                  const netTone =
                    !isMasked && row.netSavingsPaisa < 0
                      ? 'text-[var(--status-rose-fg)]'
                      : !isMasked && row.netSavingsPaisa > 0
                        ? 'text-[var(--status-emerald-fg)]'
                        : 'text-[var(--text-primary)]';

                  return (
                    <tr
                      key={row.monthKey}
                      className={isActive ? 'bg-[var(--accent-soft)]/35' : undefined}
                    >
                      <th
                        scope="row"
                        className="py-3 pr-4 text-left font-medium text-[var(--text-primary)]"
                      >
                        <div className="flex items-center gap-2">
                          <span>{formatMonthLabel(row.monthKey)}</span>
                          {isActive ? (
                            <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-soft-fg)]">
                              Active
                            </span>
                          ) : null}
                        </div>
                      </th>
                      <td className="px-3 py-3 text-right align-top">
                        <MoneyAmount
                          paisa={row.savedThisMonthPaisa}
                          className="font-semibold text-[var(--status-emerald-fg)]"
                        />
                        <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                          Liquid: <MoneyAmount paisa={row.savedIntoLiquidSavingsPaisa} /> · Inv:{' '}
                          <MoneyAmount paisa={row.savedIntoInvestmentsPaisa} />
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right align-top">
                        <MoneyAmount
                          paisa={row.withdrawnThisMonthPaisa}
                          className="font-semibold text-[var(--text-primary)]"
                        />
                        <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                          Liquid: <MoneyAmount paisa={row.withdrawnFromLiquidSavingsPaisa} /> · Inv:{' '}
                          <MoneyAmount paisa={row.withdrawnFromInvestmentsPaisa} />
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right align-top">
                        <MoneyAmount
                          paisa={row.netSavingsPaisa}
                          className={`font-semibold ${netTone}`}
                        />
                      </td>
                      <td className="px-3 py-3 text-right align-top text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                        {isMasked
                          ? '****'
                          : formatRate(row.savingsRatePercent, row.totalIncomePaisa)}
                      </td>
                      <td className="py-3 pl-3 text-right align-top">
                        <MoneyAmount
                          paisa={row.endingTotalWealthSavingsPaisa}
                          className="font-semibold text-[var(--text-primary)]"
                        />
                        <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                          Liquid: <MoneyAmount paisa={row.endingLiquidSavingsBalancePaisa} /> · Inv:{' '}
                          <MoneyAmount paisa={row.endingInvestmentsBalancePaisa} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile stacked cards */}
          <ul className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] md:hidden">
            {rowsDesc.map((row) => {
              const isActive = row.monthKey === activeMonthKey;
              const netTone =
                !isMasked && row.netSavingsPaisa < 0
                  ? 'text-[var(--status-rose-fg)]'
                  : !isMasked && row.netSavingsPaisa > 0
                    ? 'text-[var(--status-emerald-fg)]'
                    : 'text-[var(--text-primary)]';

              return (
                <li
                  key={row.monthKey}
                  className={`space-y-2.5 p-3.5 ${isActive ? 'bg-[var(--accent-soft)]/30' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[var(--text-primary)]">
                        {formatMonthLabel(row.monthKey)}
                      </span>
                      {isActive ? (
                        <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-soft-fg)]">
                          Active
                        </span>
                      ) : null}
                    </div>
                    <span className="text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                      {isMasked ? '****' : formatRate(row.savingsRatePercent, row.totalIncomePaisa)}
                    </span>
                  </div>

                  <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                    <div>
                      <dt className="text-[var(--text-muted)]">Saved</dt>
                      <dd className="mt-0.5">
                        <MoneyAmount
                          paisa={row.savedThisMonthPaisa}
                          className="font-semibold text-[var(--status-emerald-fg)]"
                        />
                        <div className="text-[11px] text-[var(--text-muted)]">
                          L: <MoneyAmount paisa={row.savedIntoLiquidSavingsPaisa} /> · I:{' '}
                          <MoneyAmount paisa={row.savedIntoInvestmentsPaisa} />
                        </div>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-muted)]">Withdrawn</dt>
                      <dd className="mt-0.5">
                        <MoneyAmount
                          paisa={row.withdrawnThisMonthPaisa}
                          className="font-semibold text-[var(--text-primary)]"
                        />
                        <div className="text-[11px] text-[var(--text-muted)]">
                          L: <MoneyAmount paisa={row.withdrawnFromLiquidSavingsPaisa} /> · I:{' '}
                          <MoneyAmount paisa={row.withdrawnFromInvestmentsPaisa} />
                        </div>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-muted)]">Net Savings</dt>
                      <dd className="mt-0.5">
                        <MoneyAmount
                          paisa={row.netSavingsPaisa}
                          className={`font-semibold ${netTone}`}
                        />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-muted)]">Ending Wealth</dt>
                      <dd className="mt-0.5">
                        <MoneyAmount
                          paisa={row.endingTotalWealthSavingsPaisa}
                          className="font-semibold text-[var(--text-primary)]"
                        />
                        <div className="text-[11px] text-[var(--text-muted)]">
                          L: <MoneyAmount paisa={row.endingLiquidSavingsBalancePaisa} /> · I:{' '}
                          <MoneyAmount paisa={row.endingInvestmentsBalancePaisa} />
                        </div>
                      </dd>
                    </div>
                  </dl>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
});

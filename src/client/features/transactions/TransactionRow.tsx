import { useState } from 'react';
import { utcToLocalTimeHHMM } from '../../../shared/calendar';
import { EntityBadge } from '../../components/EntityIcons';
import {
  ArrowLeftRightIcon,
  ChevronDownIcon,
  PencilIcon,
  ScaleIcon,
  SplitIcon,
  TrashIcon,
} from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { usePrivacyMask } from '../../privacy/privacy-context';
import type { IndexedTransaction } from '../history/history-filter';
import { useTransactionLinkCallbacks } from './transaction-hooks';

export interface TransactionRowProps {
  item: IndexedTransaction;
  timeZone: string;
  categoryNameById?: ReadonlyMap<string, string>;
  onEdit: (transactionId: string) => void;
  onDelete: (transactionId: string) => void;
  showDate?: boolean;
}

function getAmountClass(
  kind: IndexedTransaction['transaction']['kind'],
  amountPaisa: number,
  isMasked: boolean,
) {
  if (kind === 'income') {
    return 'text-[var(--status-emerald-fg)]';
  }
  if (kind === 'expense') {
    return 'text-[var(--text-primary)]';
  }
  if (kind === 'balance_adjustment') {
    if (isMasked) {
      return 'text-[var(--text-primary)]';
    }
    return amountPaisa >= 0 ? 'text-[var(--status-emerald-fg)]' : 'text-[var(--status-rose-fg)]';
  }
  return 'text-[var(--text-secondary)]';
}

function getAmountPrefix(kind: IndexedTransaction['transaction']['kind'], amountPaisa: number) {
  if (kind === 'income') return '+';
  if (kind === 'expense') return '-';
  if (kind === 'balance_adjustment' && amountPaisa > 0) return '+';
  return '';
}

/**
 * Reusable Transaction Row component (exported for History, Analytics drill-downs,
 * Tuition/Debt contexts in Phases 7 & 10). Honors Privacy Mask strictly via `<MoneyAmount />`
 * and uses `content-visibility: auto` (`.fp-ledger-item`) for smooth 2,000+ row scrolls.
 */
export function TransactionRow({
  item,
  timeZone,
  categoryNameById,
  onEdit,
  onDelete,
  showDate = false,
}: TransactionRowProps) {
  const [splitsExpanded, setSplitsExpanded] = useState(false);
  const linkCallbacks = useTransactionLinkCallbacks();
  const {
    state: { isMasked },
  } = usePrivacyMask();

  const {
    transaction: tx,
    splits,
    linkedFees,
    wallet,
    targetWallet,
    subCategory,
    parentCategory,
  } = item;
  const timeLabel = utcToLocalTimeHHMM(tx.occurredAt, timeZone);

  const primaryTitle = (() => {
    if (tx.kind === 'transfer') {
      return `${wallet?.name ?? 'Unknown'} → ${targetWallet?.name ?? 'Unknown'}`;
    }
    if (tx.kind === 'balance_adjustment') {
      return `Balance Adjustment · ${wallet?.name ?? 'Wallet'}`;
    }
    if (tx.kind === 'debt_movement') {
      return `${item.contact?.name ?? 'Contact'} · Debt movement`;
    }
    if (tx.isSplit) {
      return tx.note ?? `Split (${String(splits.length)} items)`;
    }
    return subCategory?.name ?? (tx.kind === 'income' ? 'Income' : 'Expense');
  })();

  const subtitleParts: string[] = [];
  if (showDate) {
    subtitleParts.push(tx.date);
  }
  subtitleParts.push(timeLabel);
  if (tx.kind === 'expense' || tx.kind === 'income') {
    if (wallet !== undefined) {
      subtitleParts.push(wallet.name);
    }
    if (!tx.isSplit && parentCategory !== undefined) {
      subtitleParts.push(parentCategory.name);
    }
  } else if (tx.kind === 'debt_movement' && wallet !== undefined) {
    subtitleParts.push(wallet.name);
  }

  const feeTotal = linkedFees.reduce((sum, fee) => sum + fee.totalAmountPaisa, 0);

  return (
    <li className="fp-ledger-item border-b border-[var(--border-subtle)] last:border-b-0">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-[var(--surface-panel)]/70">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {tx.kind === 'transfer' ? (
            <span
              aria-hidden="true"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--status-slate-bg)] text-[var(--status-slate-fg)]"
            >
              <ArrowLeftRightIcon className="h-4 w-4" />
            </span>
          ) : tx.kind === 'balance_adjustment' ? (
            <span
              aria-hidden="true"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-panel)] text-[var(--text-secondary)]"
            >
              <ScaleIcon className="h-4 w-4" />
            </span>
          ) : tx.isSplit ? (
            <span
              aria-hidden="true"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]"
            >
              <SplitIcon className="h-4 w-4" />
            </span>
          ) : (
            <EntityBadge
              icon={subCategory?.icon ?? (tx.kind === 'income' ? 'trending-up' : 'circle')}
              color={subCategory?.color ?? (tx.kind === 'income' ? '#10b981' : '#64748b')}
            />
          )}

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => {
                onEdit(tx.id);
              }}
              className="block w-full min-w-0 rounded-md text-left"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                  {primaryTitle}
                </span>
                {tx.isSplit ? (
                  <span className="rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-soft-fg)]">
                    Split · {splits.length}
                  </span>
                ) : null}
                {(tx.kind === 'expense' || tx.kind === 'income') && !tx.isSplit ? (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                      tx.necessity === 'want'
                        ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-fg)]'
                        : 'bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
                    }`}
                  >
                    {tx.necessity === 'want' ? 'Want' : 'Essential'}
                  </span>
                ) : null}
                {tx.linkedParentTransactionId !== null ? (
                  <span className="rounded-md bg-[var(--status-amber-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-amber-fg)]">
                    Linked Fee
                  </span>
                ) : null}
                {linkedFees.length > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-[var(--status-amber-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-amber-fg)]">
                    Fee <MoneyAmount paisa={feeTotal} />
                  </span>
                ) : null}
                {tx.kind === 'debt_movement' ? (
                  <span className="rounded-md bg-[var(--status-slate-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-slate-fg)]">
                    Cashflow-Isolated
                  </span>
                ) : null}
              </div>

              <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                <span className="tabular-nums">{subtitleParts.join(' · ')}</span>
                {!tx.isSplit && tx.note !== null ? ` · ${tx.note}` : ''}
              </p>
            </button>

            {item.tagSet.size > 0 ||
            item.student !== undefined ||
            item.contact !== undefined ||
            tx.recurringRuleId !== null ? (
              <div className="mt-1 flex flex-wrap items-center gap-1">
                {item.student !== undefined ? (
                  linkCallbacks.onInspectLinkedTuition !== undefined ? (
                    <button
                      type="button"
                      onClick={() => {
                        const studentId = item.student?.id;
                        if (studentId !== undefined) {
                          linkCallbacks.onInspectLinkedTuition?.(studentId);
                        }
                      }}
                      className="rounded bg-[var(--status-emerald-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-emerald-fg)] hover:brightness-95"
                    >
                      Tuition: {item.student.name}
                    </button>
                  ) : (
                    <span className="rounded bg-[var(--status-emerald-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-emerald-fg)]">
                      Tuition: {item.student.name}
                    </span>
                  )
                ) : null}
                {item.contact !== undefined ? (
                  linkCallbacks.onInspectLinkedDebt !== undefined &&
                  tx.sourceDebtEntryId !== null ? (
                    <button
                      type="button"
                      onClick={() => {
                        const contactId = item.contact?.id;
                        const debtId = tx.sourceDebtEntryId;
                        if (contactId !== undefined && debtId !== null) {
                          linkCallbacks.onInspectLinkedDebt?.(contactId, debtId);
                        }
                      }}
                      className="rounded bg-[var(--status-slate-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-slate-fg)] hover:brightness-95"
                    >
                      Contact: {item.contact.name}
                    </button>
                  ) : (
                    <span className="rounded bg-[var(--status-slate-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-slate-fg)]">
                      Contact: {item.contact.name}
                    </span>
                  )
                ) : null}
                {tx.recurringRuleId !== null ? (
                  linkCallbacks.onInspectLinkedRecurring !== undefined ? (
                    <button
                      type="button"
                      onClick={() => {
                        const ruleId = tx.recurringRuleId;
                        if (ruleId !== null) {
                          linkCallbacks.onInspectLinkedRecurring?.(ruleId);
                        }
                      }}
                      className="rounded bg-[var(--surface-panel)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                    >
                      Recurring Bill
                    </button>
                  ) : (
                    <span className="rounded bg-[var(--surface-panel)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                      Recurring Bill
                    </span>
                  )
                ) : null}
                {[...item.tagSet].slice(0, 4).map((tag) => (
                  <span
                    key={tag}
                    className="rounded bg-[var(--surface-panel)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]"
                  >
                    #{tag}
                  </span>
                ))}
                {item.tagSet.size > 4 ? (
                  <span className="text-[10px] text-[var(--text-muted)]">
                    +{String(item.tagSet.size - 4)}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <div className="text-right">
            <span
              className={`text-sm font-semibold tabular-nums ${getAmountClass(tx.kind, tx.totalAmountPaisa, isMasked)}`}
            >
              {isMasked ? null : getAmountPrefix(tx.kind, tx.totalAmountPaisa)}
              <MoneyAmount paisa={tx.totalAmountPaisa} />
            </span>
          </div>

          {tx.isSplit && splits.length > 0 ? (
            <button
              type="button"
              aria-expanded={splitsExpanded}
              aria-label={splitsExpanded ? 'Collapse split breakdown' : 'Expand split breakdown'}
              onClick={() => {
                setSplitsExpanded((prev) => !prev);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <ChevronDownIcon
                className={`h-4 w-4 transition-transform ${splitsExpanded ? 'rotate-180' : ''}`}
              />
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => {
              onEdit(tx.id);
            }}
            aria-label={`Edit ${primaryTitle}`}
            title="Edit"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <PencilIcon className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              onDelete(tx.id);
            }}
            aria-label={`Delete ${primaryTitle}`}
            title="Delete"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--status-rose-bg)] hover:text-[var(--status-rose-fg)]"
          >
            <TrashIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {splitsExpanded && tx.isSplit && splits.length > 0 ? (
        <ul className="space-y-1 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)]/60 px-4 py-2.5 pl-14">
          {splits.map((sp) => {
            const spCatName = categoryNameById?.get(sp.subCategoryId);
            const spLabel =
              spCatName !== undefined
                ? sp.note !== null
                  ? `${spCatName} · ${sp.note}`
                  : spCatName
                : (sp.note ?? 'Split line');
            return (
              <li key={sp.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0 flex-1">
                  <span className="font-medium text-[var(--text-primary)]">{spLabel}</span>
                  <span
                    className={`ml-1.5 rounded px-1 py-0.5 text-[10px] font-medium ${
                      sp.necessity === 'want'
                        ? 'bg-[var(--status-amber-bg)] text-[var(--status-amber-fg)]'
                        : 'bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
                    }`}
                  >
                    {sp.necessity === 'want' ? 'Want' : 'Essential'}
                  </span>
                  {sp.tags.map((tag) => (
                    <span key={tag} className="ml-1 text-[10px] text-[var(--text-muted)]">
                      #{tag}
                    </span>
                  ))}
                </div>
                <MoneyAmount
                  paisa={sp.amountPaisa}
                  className="font-semibold text-[var(--text-secondary)]"
                />
              </li>
            );
          })}
        </ul>
      ) : null}
    </li>
  );
}

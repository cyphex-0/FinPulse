import { useEffect, useRef, useState } from 'react';
import { BENTO_CARD, BENTO_HEADING, BENTO_META } from '../../components/bento-tokens';
import { ExternalLinkIcon, InfoIcon, XIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { formatMonthLabel } from '../../month/month-state';
import { usePreferences } from '../../preferences/preferences-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useQuickAdd } from '../transactions/quick-add-context';
import {
  restoreDeletedTransaction,
  softDeleteTransactionWithLinks,
} from '../transactions/transaction-service';
import { TransactionRow } from '../transactions/TransactionRow';
import { useUndoToast } from '../transactions/undo-toast-context';
import type { DrillDownRowsResult, ResolvedDrillDown } from './analytics-types';

export interface AnalyticsDrillDownPanelProps {
  resolved: ResolvedDrillDown;
  rows: DrillDownRowsResult;
  categoryNameById: ReadonlyMap<string, string>;
  onJumpToMonth?: (monthKey: string) => void;
  onClose: () => void;
}

/**
 * Interactive tap-to-drill transaction list reusing Phase 6 `<TransactionRow />`.
 * Edits, deletes, and 5-second Undo Toasts trigger Dexie live-query recomputation,
 * instantly refreshing all Analytics KPIs, charts, waste metrics, and this panel.
 */
export function AnalyticsDrillDownPanel({
  resolved,
  rows,
  categoryNameById,
  onJumpToMonth,
  onClose,
}: AnalyticsDrillDownPanelProps) {
  const { timeZone } = usePreferences();
  const {
    actions: { openEditTransaction },
  } = useQuickAdd();
  const { showUndoToast } = useUndoToast();
  const [actionError, setActionError] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const lastScrolledKeyRef = useRef<string>('');

  const keySignature = JSON.stringify(resolved.key);

  useEffect(() => {
    if (lastScrolledKeyRef.current === keySignature) {
      return;
    }
    lastScrolledKeyRef.current = keySignature;
    if (typeof window === 'undefined' || sectionRef.current === null) {
      return;
    }
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    sectionRef.current.scrollIntoView({
      behavior: reduced ? 'auto' : 'smooth',
      block: 'nearest',
    });
  }, [keySignature]);

  const handleDelete = (transactionId: string) => {
    setActionError(null);
    void softDeleteTransactionWithLinks(getDefaultSyncOutbox(), getAppDb(), transactionId)
      .then((payload) => {
        if (payload !== null) {
          showUndoToast({
            message: payload.label,
            onUndo: async () => {
              await restoreDeletedTransaction(getDefaultSyncOutbox(), getAppDb(), payload);
            },
          });
        }
      })
      .catch((err: unknown) => {
        setActionError(err instanceof Error ? err.message : 'Unable to delete transaction.');
      });
  };

  return (
    <section
      ref={sectionRef}
      aria-labelledby="analytics-drilldown-title"
      className={`${BENTO_CARD} space-y-3 border-[var(--accent)]`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="analytics-drilldown-title" className={BENTO_HEADING}>
            {resolved.title}
          </h2>
          <p className={BENTO_META}>
            {resolved.subtitle} · {String(rows.items.length)}{' '}
            {rows.items.length === 1 ? 'receipt' : 'receipts'}
            {resolved.lineCount !== undefined
              ? ` (${String(resolved.lineCount)} ${resolved.lineCount === 1 ? 'line' : 'lines'})`
              : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3 py-1.5 text-right">
            <span className="block text-[10px] font-medium text-[var(--text-muted)]">
              Slice Total
            </span>
            <MoneyAmount
              paisa={resolved.sliceAmountPaisa}
              className="text-sm font-semibold text-[var(--text-primary)]"
            />
          </div>

          {resolved.jumpToMonthKey !== undefined && onJumpToMonth !== undefined ? (
            <button
              type="button"
              onClick={() => {
                if (resolved.jumpToMonthKey !== undefined) {
                  onJumpToMonth(resolved.jumpToMonthKey);
                }
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
            >
              <ExternalLinkIcon className="h-3.5 w-3.5" />
              <span>Open {formatMonthLabel(resolved.jumpToMonthKey)}</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close drill-down list"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>
      </div>

      {resolved.containsSplits && rows.hasSplitReceipts ? (
        <div
          role="note"
          className="flex items-start gap-2 rounded-lg border border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] px-3 py-2 text-xs text-[var(--status-slate-fg)]"
        >
          <InfoIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <p>
            Slice total (<MoneyAmount paisa={resolved.sliceAmountPaisa} className="font-semibold" />
            ) sums matching line items only. Split receipts below show full receipt headers totaling{' '}
            <MoneyAmount paisa={rows.receiptHeaderTotalPaisa} className="font-semibold" />.
          </p>
        </div>
      ) : null}

      {actionError !== null ? (
        <p
          role="alert"
          className="rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
        >
          {actionError}
        </p>
      ) : null}

      <ul className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
        {rows.items.map((item) => (
          <TransactionRow
            key={item.transaction.id}
            item={item}
            timeZone={timeZone}
            categoryNameById={categoryNameById}
            showDate
            onEdit={openEditTransaction}
            onDelete={handleDelete}
          />
        ))}
      </ul>
    </section>
  );
}

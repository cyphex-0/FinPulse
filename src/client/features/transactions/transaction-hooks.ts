import { createContext, use } from 'react';
import type { Transaction, TransactionKind, TransactionSplit } from '../../../shared/schema';
import type { SyncedRecordRef } from '../../sync/outbox';

export interface UndoDeletePayload {
  transactionId: string;
  kind: TransactionKind;
  label: string;
  restorableRefs: SyncedRecordRef[];
  linkedFeeIds?: string[];
  hadTuitionLink?: string | null;
  hadRecurringRuleId?: string | null;
  hadDebtEntryId?: string | null;
}

export interface TransactionSaveEvent {
  transaction: Transaction;
  splits: readonly TransactionSplit[];
  isNew: boolean;
  previousTransaction?: Transaction;
}

/**
 * Extensible lifecycle hooks so Phase 7 (Tuition status & Debt consistency) and
 * Phase 8 (Recurring occurrence links) react cleanly without rewriting History rows.
 */
export interface TransactionLifecycleHooks {
  onAfterSave?: (event: TransactionSaveEvent) => void | Promise<void>;
  onBeforeDelete?: (transaction: Transaction) => void | Promise<void>;
  onAfterDelete?: (payload: UndoDeletePayload) => void | Promise<void>;
  onAfterRestore?: (payload: UndoDeletePayload) => void | Promise<void>;
}

/**
 * Optional navigation callbacks passed from Phases 7 & 8 into TransactionRow / HistoryView
 * so linked chips open owning Student, Contact/Debt, or Recurring Rule views directly.
 */
export interface TransactionLinkCallbacks {
  onInspectLinkedTuition?: (studentId: string) => void;
  onInspectLinkedDebt?: (contactId: string, debtEntryId: string) => void;
  onInspectLinkedRecurring?: (ruleId: string) => void;
}

const lifecycleListeners = new Set<TransactionLifecycleHooks>();

export function registerTransactionLifecycleHooks(hooks: TransactionLifecycleHooks): () => void {
  lifecycleListeners.add(hooks);
  return () => {
    lifecycleListeners.delete(hooks);
  };
}

export function mergeLifecycleHooks(
  explicit?: TransactionLifecycleHooks,
): TransactionLifecycleHooks[] {
  const list = [...lifecycleListeners];
  if (explicit !== undefined) {
    list.push(explicit);
  }
  return list;
}

export const TransactionLinksContext = createContext<TransactionLinkCallbacks>({});

export function useTransactionLinkCallbacks(): TransactionLinkCallbacks {
  return use(TransactionLinksContext);
}

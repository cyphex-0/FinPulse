import { createContext, use } from 'react';
import type { LocalDate } from '../../../shared/calendar';

export interface OpenQuickAddExpenseOptions {
  subCategoryId?: string;
  walletId?: string;
  date?: LocalDate;
}

export type QuickAddDrawerMode =
  | { kind: 'closed' }
  | { kind: 'create_expense'; preset?: OpenQuickAddExpenseOptions }
  | { kind: 'edit_transaction'; transactionId: string };

export interface QuickAddContextValue {
  state: {
    mode: QuickAddDrawerMode;
  };
  actions: {
    openNewExpense: (preset?: OpenQuickAddExpenseOptions) => void;
    openEditTransaction: (transactionId: string) => void;
    closeQuickAdd: () => void;
  };
}

export const QuickAddContext = createContext<QuickAddContextValue | null>(null);

export function useQuickAdd(): QuickAddContextValue {
  const ctx = use(QuickAddContext);
  if (ctx === null) {
    throw new Error('useQuickAdd must be used within QuickAddProvider.');
  }
  return ctx;
}

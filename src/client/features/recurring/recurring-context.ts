import { createContext, use } from 'react';
import type { LocalDate } from '../../../shared/calendar';
import type { Paisa } from '../../../shared/money';

export interface MarkBillPaidOptions {
  ruleId: string;
  cycleKey: string;
  scheduledDate: LocalDate;
  estimatedAmountPaisa: Paisa;
  defaultWalletId: string | null;
  title: string;
}

export type RecurringDrawerMode =
  | { kind: 'closed' }
  | { kind: 'create_rule' }
  | { kind: 'edit_rule'; ruleId: string }
  | { kind: 'mark_paid'; bill: MarkBillPaidOptions };

export interface RecurringContextValue {
  state: {
    mode: RecurringDrawerMode;
  };
  actions: {
    openNewRule: () => void;
    openEditRule: (ruleId: string) => void;
    openMarkBillPaid: (bill: MarkBillPaidOptions) => void;
    closeDrawer: () => void;
    triggerMaterialize: (ruleId?: string) => Promise<void>;
  };
  meta: {
    isMaterializing: boolean;
  };
}

export const RecurringContext = createContext<RecurringContextValue | null>(null);

export function useRecurring(): RecurringContextValue {
  const ctx = use(RecurringContext);
  if (ctx === null) {
    throw new Error('useRecurring must be used within RecurringProvider.');
  }
  return ctx;
}

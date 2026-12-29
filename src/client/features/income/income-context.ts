import { createContext, use } from 'react';
import type { LocalDate, MonthKey } from '../../../shared/calendar';
import type { Paisa } from '../../../shared/money';

export interface OpenNewIncomeOptions {
  walletId?: string;
  subCategoryId?: string;
  date?: LocalDate;
  amountPaisa?: Paisa;
  note?: string;
  tuitionStudentId?: string;
}

export type IncomeDrawerMode =
  | { kind: 'closed' }
  | { kind: 'create_income'; preset?: OpenNewIncomeOptions }
  | { kind: 'mark_tuition_paid'; studentId: string; monthKey: MonthKey };

export interface IncomeDrawerContextValue {
  state: {
    mode: IncomeDrawerMode;
  };
  actions: {
    openNewIncome: (preset?: OpenNewIncomeOptions) => void;
    openMarkTuitionPaid: (studentId: string, monthKey: MonthKey) => void;
    closeIncomeDrawer: () => void;
  };
}

export const IncomeDrawerContext = createContext<IncomeDrawerContextValue | null>(null);

export function useIncomeDrawer(): IncomeDrawerContextValue {
  const ctx = use(IncomeDrawerContext);
  if (ctx === null) {
    throw new Error('useIncomeDrawer must be used within IncomeDrawerProvider.');
  }
  return ctx;
}

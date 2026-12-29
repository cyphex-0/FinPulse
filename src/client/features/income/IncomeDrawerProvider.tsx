import { useCallback, useMemo, useState, type ReactNode } from 'react';
import type { MonthKey } from '../../../shared/calendar';
import {
  useCategories,
  useTransactions,
  useTransactionSplits,
  useTuitionStudents,
  useWallets,
} from '../../hooks/useFinPulseData';
import {
  IncomeDrawerContext,
  type IncomeDrawerContextValue,
  type IncomeDrawerMode,
  type OpenNewIncomeOptions,
} from './income-context';
import { CreateIncomeDrawer, MarkTuitionPaidDrawer } from './IncomeDrawer';

export function IncomeDrawerProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<IncomeDrawerMode>({ kind: 'closed' });
  const { data: wallets } = useWallets();
  const { data: categories } = useCategories();
  const { data: transactions } = useTransactions();
  const { data: splits } = useTransactionSplits();
  const { data: students } = useTuitionStudents();

  const tagSuggestions = useMemo(() => {
    const tags = new Set<string>();
    for (const tx of transactions) {
      for (const tag of tx.tags) tags.add(tag);
    }
    for (const sp of splits) {
      for (const tag of sp.tags) tags.add(tag);
    }
    return [...tags].sort();
  }, [transactions, splits]);

  const openNewIncome = useCallback((preset?: OpenNewIncomeOptions) => {
    setMode(preset !== undefined ? { kind: 'create_income', preset } : { kind: 'create_income' });
  }, []);

  const openMarkTuitionPaid = useCallback((studentId: string, monthKey: MonthKey) => {
    setMode({ kind: 'mark_tuition_paid', studentId, monthKey });
  }, []);

  const closeIncomeDrawer = useCallback(() => {
    setMode({ kind: 'closed' });
  }, []);

  const value = useMemo<IncomeDrawerContextValue>(
    () => ({
      state: { mode },
      actions: { openNewIncome, openMarkTuitionPaid, closeIncomeDrawer },
    }),
    [mode, openNewIncome, openMarkTuitionPaid, closeIncomeDrawer],
  );

  const activeStudent =
    mode.kind === 'mark_tuition_paid'
      ? students.find((s) => s.id === mode.studentId && s.deletedAt === null)
      : undefined;

  return (
    <IncomeDrawerContext value={value}>
      {children}
      {mode.kind === 'create_income' ? (
        <CreateIncomeDrawer
          wallets={wallets}
          categories={categories}
          tagSuggestions={tagSuggestions}
          {...(mode.preset !== undefined ? { preset: mode.preset } : {})}
          onClose={closeIncomeDrawer}
        />
      ) : mode.kind === 'mark_tuition_paid' && activeStudent !== undefined ? (
        <MarkTuitionPaidDrawer
          student={activeStudent}
          monthKey={mode.monthKey}
          wallets={wallets}
          categories={categories}
          tagSuggestions={tagSuggestions}
          onClose={closeIncomeDrawer}
        />
      ) : null}
    </IncomeDrawerContext>
  );
}

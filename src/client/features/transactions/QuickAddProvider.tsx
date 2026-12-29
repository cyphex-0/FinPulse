import { useCallback, useMemo, useState, type ReactNode } from 'react';
import {
  useCategories,
  useTransactions,
  useTransactionSplits,
  useWallets,
} from '../../hooks/useFinPulseData';
import { useTransferDrawer } from '../transfers/transfer-context';
import {
  QuickAddContext,
  type OpenQuickAddExpenseOptions,
  type QuickAddContextValue,
  type QuickAddDrawerMode,
} from './quick-add-context';
import { CreateExpenseDrawer, EditTransactionDrawer } from './QuickAddDrawer';

export function QuickAddProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<QuickAddDrawerMode>({ kind: 'closed' });
  const { data: wallets } = useWallets();
  const { data: categories } = useCategories();
  const { data: transactions } = useTransactions();
  const { data: splits } = useTransactionSplits();
  const { openEditTransfer } = useTransferDrawer();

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

  const openNewExpense = useCallback((preset?: OpenQuickAddExpenseOptions) => {
    setMode(preset !== undefined ? { kind: 'create_expense', preset } : { kind: 'create_expense' });
  }, []);

  const openEditTransaction = useCallback(
    (transactionId: string) => {
      const tx = transactions.find((t) => t.id === transactionId && t.deletedAt === null);
      if (tx !== undefined) {
        if (tx.kind === 'transfer') {
          openEditTransfer(tx.id);
          return;
        }
        if (tx.linkedParentTransactionId !== null) {
          // Editing a linked transfer fee opens the parent Transfer drawer so fee stays synced.
          openEditTransfer(tx.linkedParentTransactionId);
          return;
        }
      }
      setMode({ kind: 'edit_transaction', transactionId });
    },
    [transactions, openEditTransfer],
  );

  const closeQuickAdd = useCallback(() => {
    setMode({ kind: 'closed' });
  }, []);

  const value = useMemo<QuickAddContextValue>(
    () => ({
      state: { mode },
      actions: { openNewExpense, openEditTransaction, closeQuickAdd },
    }),
    [mode, openNewExpense, openEditTransaction, closeQuickAdd],
  );

  return (
    <QuickAddContext value={value}>
      {children}
      {mode.kind === 'create_expense' ? (
        <CreateExpenseDrawer
          wallets={wallets}
          categories={categories}
          tagSuggestions={tagSuggestions}
          {...(mode.preset !== undefined ? { preset: mode.preset } : {})}
          onClose={closeQuickAdd}
        />
      ) : mode.kind === 'edit_transaction' ? (
        <EditTransactionDrawer
          transactionId={mode.transactionId}
          wallets={wallets}
          categories={categories}
          transactions={transactions}
          splits={splits}
          tagSuggestions={tagSuggestions}
          onClose={closeQuickAdd}
        />
      ) : null}
    </QuickAddContext>
  );
}

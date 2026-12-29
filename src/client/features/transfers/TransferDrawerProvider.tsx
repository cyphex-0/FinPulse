import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useCategories, useTransactions, useWallets } from '../../hooks/useFinPulseData';
import {
  TransferDrawerContext,
  type OpenTransferOptions,
  type TransferDrawerContextValue,
  type TransferDrawerMode,
} from './transfer-context';
import { CreateTransferDrawer, EditTransferDrawer } from './TransferDrawer';

export function TransferDrawerProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<TransferDrawerMode>({ kind: 'closed' });
  const { data: wallets } = useWallets();
  const { data: categories } = useCategories();
  const { data: transactions } = useTransactions();

  const openNewTransfer = useCallback((preset?: OpenTransferOptions) => {
    setMode(preset !== undefined ? { kind: 'create', preset } : { kind: 'create' });
  }, []);

  const openEditTransfer = useCallback((transferId: string) => {
    setMode({ kind: 'edit', transferId });
  }, []);

  const closeTransfer = useCallback(() => {
    setMode({ kind: 'closed' });
  }, []);

  const value = useMemo<TransferDrawerContextValue>(
    () => ({ mode, openNewTransfer, openEditTransfer, closeTransfer }),
    [mode, openNewTransfer, openEditTransfer, closeTransfer],
  );

  return (
    <TransferDrawerContext value={value}>
      {children}
      {mode.kind === 'create' ? (
        <CreateTransferDrawer
          wallets={wallets}
          categories={categories}
          transactions={transactions}
          {...(mode.preset !== undefined ? { preset: mode.preset } : {})}
          onClose={closeTransfer}
        />
      ) : mode.kind === 'edit' ? (
        <EditTransferDrawer
          transferId={mode.transferId}
          wallets={wallets}
          categories={categories}
          transactions={transactions}
          onClose={closeTransfer}
        />
      ) : null}
    </TransferDrawerContext>
  );
}

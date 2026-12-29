import { createContext, use } from 'react';

export interface OpenTransferOptions {
  sourceWalletId?: string;
  targetWalletId?: string;
}

export type TransferDrawerMode =
  | { kind: 'closed' }
  | { kind: 'create'; preset?: OpenTransferOptions }
  | { kind: 'edit'; transferId: string };

export interface TransferDrawerContextValue {
  mode: TransferDrawerMode;
  openNewTransfer: (preset?: OpenTransferOptions) => void;
  openEditTransfer: (transferId: string) => void;
  closeTransfer: () => void;
}

export const TransferDrawerContext = createContext<TransferDrawerContextValue | null>(null);

export function useTransferDrawer(): TransferDrawerContextValue {
  const ctx = use(TransferDrawerContext);
  if (ctx === null) {
    throw new Error('useTransferDrawer must be used within TransferDrawerProvider.');
  }
  return ctx;
}

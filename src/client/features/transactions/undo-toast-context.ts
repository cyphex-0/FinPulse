import { createContext, use } from 'react';

export const UNDO_TOAST_DURATION_MS = 5000;

export interface UndoToastItem {
  id: number;
  message: string;
  undoLabel?: string;
  onUndo: () => Promise<void> | void;
}

export interface UndoToastContextValue {
  showUndoToast: (item: Omit<UndoToastItem, 'id'>) => void;
  dismissToast: () => void;
}

export const UndoToastContext = createContext<UndoToastContextValue | null>(null);

export function useUndoToast(): UndoToastContextValue {
  const ctx = use(UndoToastContext);
  if (ctx === null) {
    throw new Error('useUndoToast must be used within UndoToastProvider.');
  }
  return ctx;
}

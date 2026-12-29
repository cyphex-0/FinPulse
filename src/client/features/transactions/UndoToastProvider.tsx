import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { RotateCcwIcon, XIcon } from '../../components/Icons';
import {
  UNDO_TOAST_DURATION_MS,
  UndoToastContext,
  type UndoToastContextValue,
  type UndoToastItem,
} from './undo-toast-context';

export function UndoToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<UndoToastItem | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [undoError, setUndoError] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const nextIdRef = useRef(1);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const dismissToast = useCallback(() => {
    clearTimer();
    setToast(null);
    setUndoBusy(false);
    setUndoError(null);
  }, [clearTimer]);

  const showUndoToast = useCallback(
    (item: Omit<UndoToastItem, 'id'>) => {
      // Clear any previous toast timer immediately so it can never dismiss the new toast early.
      clearTimer();
      const id = nextIdRef.current;
      nextIdRef.current += 1;
      setUndoBusy(false);
      setUndoError(null);
      setToast({ ...item, id });
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setToast((current) => (current?.id === id ? null : current));
      }, UNDO_TOAST_DURATION_MS);
    },
    [clearTimer],
  );

  useEffect(() => {
    return () => {
      clearTimer();
    };
  }, [clearTimer]);

  const handleUndoClick = () => {
    if (toast === null || undoBusy) {
      return;
    }
    clearTimer();
    setUndoBusy(true);
    setUndoError(null);
    const activeToastId = toast.id;
    void Promise.resolve()
      .then(() => toast.onUndo())
      .then(() => {
        setToast((current) => (current?.id === activeToastId ? null : current));
      })
      .catch((err: unknown) => {
        setUndoError(err instanceof Error ? err.message : 'Unable to undo action.');
      })
      .finally(() => {
        setUndoBusy(false);
      });
  };

  const value = useMemo<UndoToastContextValue>(
    () => ({ showUndoToast, dismissToast }),
    [showUndoToast, dismissToast],
  );

  return (
    <UndoToastContext value={value}>
      {children}
      {toast !== null ? (
        <div
          role="status"
          aria-live="polite"
          className="fp-popover-shadow fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-4 z-[70] overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] sm:left-auto sm:w-[min(24rem,calc(100vw-2rem))] md:right-6 md:bottom-6"
        >
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                {toast.message}
              </p>
              {undoError !== null ? (
                <p role="alert" className="mt-0.5 text-xs text-[var(--status-rose-fg)]">
                  {undoError}
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={undoBusy}
                onClick={handleUndoClick}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent-soft)] px-2.5 text-xs font-semibold text-[var(--accent-soft-fg)] transition-colors hover:brightness-95 disabled:opacity-50"
              >
                <RotateCcwIcon className="h-3.5 w-3.5" />
                <span>{undoBusy ? 'Undoing…' : (toast.undoLabel ?? 'Undo')}</span>
              </button>
              <button
                type="button"
                onClick={dismissToast}
                aria-label="Dismiss notification"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
          </div>
          {!undoBusy && undoError === null ? (
            <div
              key={toast.id}
              aria-hidden="true"
              className="fp-undo-progress h-0.5 w-full bg-[var(--accent)]"
            />
          ) : null}
        </div>
      ) : null}
    </UndoToastContext>
  );
}

import { useEffect, useId, useRef } from 'react';
import { useShortcut } from '../shortcuts/shortcuts-context';
import { isTopOverlay, popOverlay, pushOverlay } from './overlay-stack';
import { AlertCircleIcon } from './Icons';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const descId = useId();
  const overlayId = useId();
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pushOverlay(overlayId);
    const frame = window.requestAnimationFrame(() => {
      cancelBtnRef.current?.focus({ preventScroll: true });
    });

    return () => {
      window.cancelAnimationFrame(frame);
      popOverlay(overlayId);
      previousFocusRef.current?.focus({ preventScroll: true });
      previousFocusRef.current = null;
    };
  }, [open, overlayId]);

  useShortcut('Escape', () => {
    if (open && isTopOverlay(overlayId) && !busy) {
      onCancel();
    }
  });

  if (!open) {
    return null;
  }

  const confirmClass =
    tone === 'danger'
      ? 'bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-500 dark:text-slate-950 dark:hover:bg-rose-400'
      : 'bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]';

  return (
    <div
      role="presentation"
      onClick={() => {
        if (!busy) {
          onCancel();
        }
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 px-4"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClick={(event) => {
          event.stopPropagation();
        }}
        className="fp-overlay-scroll fp-popover-shadow max-h-[85vh] w-full max-w-sm overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5"
      >
        <div className="flex items-start gap-3">
          {tone === 'danger' ? (
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]">
              <AlertCircleIcon className="h-5 w-5" />
            </span>
          ) : null}
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-base font-semibold text-[var(--text-primary)]">
              {title}
            </h2>
            <p id={descId} className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
              {description}
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            ref={cancelBtnRef}
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`h-9 rounded-lg px-3.5 text-xs font-semibold transition-colors disabled:opacity-50 ${confirmClass}`}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

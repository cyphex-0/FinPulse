import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useShortcut } from '../shortcuts/shortcuts-context';
import { XIcon } from './Icons';
import { isTopOverlay, popOverlay, pushOverlay } from './overlay-stack';

export interface DrawerFrameProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  size?: 'md' | 'lg';
  footer?: ReactNode;
  children: ReactNode;
}

export function DrawerFrame({
  open,
  onClose,
  title,
  description,
  size = 'md',
  footer,
  children,
}: DrawerFrameProps) {
  const titleId = useId();
  const overlayId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pushOverlay(overlayId);
    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.focus({ preventScroll: true });
    });

    return () => {
      window.cancelAnimationFrame(frame);
      popOverlay(overlayId);
      previousFocusRef.current?.focus({ preventScroll: true });
      previousFocusRef.current = null;
    };
  }, [open, overlayId]);

  useShortcut('Escape', () => {
    if (open && isTopOverlay(overlayId)) {
      onClose();
    }
  });

  if (!open) {
    return null;
  }

  const widthClass = size === 'lg' ? 'sm:max-w-xl' : 'sm:max-w-md';

  return (
    <div
      role="presentation"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 sm:items-stretch sm:justify-end"
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => {
          event.stopPropagation();
        }}
        className={`fp-overlay-scroll fp-popover-shadow flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] outline-none sm:h-full sm:max-h-screen sm:rounded-none sm:border-y-0 sm:border-r-0 sm:border-l ${widthClass}`}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="truncate text-base font-semibold text-[var(--text-primary)]"
            >
              {title}
            </h2>
            {description !== undefined ? (
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">{description}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="fp-overlay-scroll min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer !== undefined ? (
          <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--surface-panel)] px-5 py-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:pb-3.5">
            {footer}
          </div>
        ) : (
          <div className="h-[env(safe-area-inset-bottom)] shrink-0 sm:hidden" />
        )}
      </div>
    </div>
  );
}

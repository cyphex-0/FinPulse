import { formatBdt, type FormatBdtOptions } from '../../shared/format';
import type { Paisa } from '../../shared/money';

export const PRIVACY_MASK_TEXT = '****' as const;

export function formatMaskedAmount(
  paisa: Paisa,
  isMasked: boolean,
  options?: FormatBdtOptions,
): string {
  if (isMasked) {
    return PRIVACY_MASK_TEXT;
  }
  return formatBdt(paisa, options);
}

export interface SafeDocumentTitleOptions {
  isMasked: boolean;
  amountPaisa?: Paisa;
  format?: FormatBdtOptions;
  separator?: string;
}

/**
 * Builds a browser tab title that masks monetary figures as `****` whenever
 * Privacy Mask is active (preventing exposure in tabs, taskbar previews, or screenshots).
 */
export function formatSafeDocumentTitle(
  baseTitle: string,
  options: SafeDocumentTitleOptions,
): string {
  if (options.amountPaisa === undefined) {
    return baseTitle;
  }
  const separator = options.separator ?? ' — ';
  const renderedAmount = formatMaskedAmount(options.amountPaisa, options.isMasked, options.format);
  return `${baseTitle}${separator}${renderedAmount}`;
}

export interface PrivacyPersistenceAdapter {
  readInitial: () => boolean;
  writeMirror: (masked: boolean) => void;
  persistAsync: (masked: boolean) => Promise<void>;
}

export interface PrivacyStore {
  getState: () => boolean;
  setMasked: (masked: boolean) => void;
  toggle: () => boolean;
  subscribe: (listener: (masked: boolean) => void) => () => void;
}

export function createPrivacyStore(adapter: PrivacyPersistenceAdapter): PrivacyStore {
  let masked = adapter.readInitial();
  const listeners = new Set<(value: boolean) => void>();

  const notify = (): void => {
    for (const listener of listeners) {
      listener(masked);
    }
  };

  return {
    getState: () => masked,
    setMasked: (next: boolean) => {
      if (next === masked) {
        return;
      }
      masked = next;
      adapter.writeMirror(masked);
      void adapter.persistAsync(masked).catch(() => {
        // Non-fatal: in-memory state and mirror stay consistent.
      });
      notify();
    },
    toggle: () => {
      const next = !masked;
      masked = next;
      adapter.writeMirror(masked);
      void adapter.persistAsync(masked).catch(() => {
        // Non-fatal: in-memory state and mirror stay consistent.
      });
      notify();
      return masked;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

import { createContext, use, useEffect } from 'react';
import type { FormatBdtOptions } from '../../shared/format';
import type { Paisa } from '../../shared/money';
import { formatSafeDocumentTitle } from './privacy-store';

export interface PrivacyMaskContextValue {
  state: {
    isMasked: boolean;
  };
  actions: {
    toggle: () => void;
    setMasked: (masked: boolean) => void;
  };
  meta: {
    maskPlaceholder: string;
  };
}

export const PrivacyMaskContext = createContext<PrivacyMaskContextValue | null>(null);

export function usePrivacyMask(): PrivacyMaskContextValue {
  const ctx = use(PrivacyMaskContext);
  if (ctx === null) {
    throw new Error('usePrivacyMask must be used within PrivacyMaskProvider.');
  }
  return ctx;
}

export function useDocumentTitle(
  baseTitle: string,
  options?: { amountPaisa?: Paisa; format?: FormatBdtOptions },
): void {
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const amountPaisa = options?.amountPaisa;
  const format = options?.format;

  useEffect(() => {
    document.title = formatSafeDocumentTitle(baseTitle, {
      isMasked,
      ...(amountPaisa !== undefined ? { amountPaisa } : {}),
      ...(format !== undefined ? { format } : {}),
    });
  }, [baseTitle, isMasked, amountPaisa, format]);
}

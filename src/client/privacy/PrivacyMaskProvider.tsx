import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { z } from 'zod';
import {
  LOCAL_STATE_KEYS,
  UI_MIRROR_KEYS,
  readLocalState,
  safeReadStorageMirror,
  safeWriteStorageMirror,
  writeLocalState,
} from '../storage/local-state';
import { PrivacyMaskContext, type PrivacyMaskContextValue } from './privacy-context';
import { PRIVACY_MASK_TEXT, createPrivacyStore } from './privacy-store';

export function PrivacyMaskProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() =>
    createPrivacyStore({
      readInitial: () => safeReadStorageMirror(UI_MIRROR_KEYS.privacyMask) === '1',
      writeMirror: (masked) => {
        safeWriteStorageMirror(UI_MIRROR_KEYS.privacyMask, masked ? '1' : '0');
      },
      persistAsync: (masked) => writeLocalState(LOCAL_STATE_KEYS.privacyMaskEnabled, masked),
    }),
  );

  const isMasked = useSyncExternalStore(store.subscribe, store.getState, () => false);

  useEffect(() => {
    let active = true;
    void readLocalState(LOCAL_STATE_KEYS.privacyMaskEnabled, z.boolean()).then((saved) => {
      if (!active || saved === null) {
        return;
      }
      store.setMasked(saved);
    });
    return () => {
      active = false;
    };
  }, [store]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === UI_MIRROR_KEYS.privacyMask && event.newValue !== null) {
        store.setMasked(event.newValue === '1');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
    };
  }, [store]);

  const toggle = useCallback(() => {
    store.toggle();
  }, [store]);

  const setMasked = useCallback(
    (masked: boolean) => {
      store.setMasked(masked);
    },
    [store],
  );

  const value = useMemo<PrivacyMaskContextValue>(
    () => ({
      state: { isMasked },
      actions: { toggle, setMasked },
      meta: { maskPlaceholder: PRIVACY_MASK_TEXT },
    }),
    [isMasked, toggle, setMasked],
  );

  return <PrivacyMaskContext value={value}>{children}</PrivacyMaskContext>;
}

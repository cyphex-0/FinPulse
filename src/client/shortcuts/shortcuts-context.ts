import { createContext, use, useEffect, useRef } from 'react';
import type { ShortcutHandler, ShortcutKey, ShortcutOptions } from './shortcut-registry';

export interface ShortcutsContextValue {
  state: {
    activeKeys: readonly ShortcutKey[];
  };
  actions: {
    register: (key: ShortcutKey, handler: ShortcutHandler, options?: ShortcutOptions) => () => void;
  };
  meta: {
    descriptions: Readonly<Record<ShortcutKey, string>>;
  };
}

export const SHORTCUT_DESCRIPTIONS: Readonly<Record<ShortcutKey, string>> = {
  n: 'New Expense',
  i: 'Add Income',
  t: 'Transfer',
  '/': 'Quick Search',
  p: 'Toggle Privacy Mask',
  Escape: 'Close Active Panel',
};

export const SHORTCUT_KEYS: readonly ShortcutKey[] = ['n', 'i', 't', '/', 'p', 'Escape'];

export function formatShortcutKeycap(key: ShortcutKey): string {
  if (key === 'Escape') {
    return 'Esc';
  }
  return key.length === 1 ? key.toUpperCase() : key;
}

export const ShortcutsContext = createContext<ShortcutsContextValue | null>(null);

export function useShortcuts(): ShortcutsContextValue {
  const ctx = use(ShortcutsContext);
  if (ctx === null) {
    throw new Error('useShortcuts must be used within KeyboardShortcutsProvider.');
  }
  return ctx;
}

export function useShortcut(
  key: ShortcutKey,
  handler: ShortcutHandler,
  options?: ShortcutOptions,
): void {
  const {
    actions: { register },
  } = useShortcuts();
  const handlerRef = useRef<ShortcutHandler>(handler);
  useEffect(() => {
    handlerRef.current = handler;
  });

  const allowInEditable = options?.allowInEditable ?? false;

  useEffect(() => {
    return register(
      key,
      (event) => {
        handlerRef.current(event);
      },
      { allowInEditable },
    );
  }, [key, register, allowInEditable]);
}

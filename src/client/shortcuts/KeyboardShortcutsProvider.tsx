import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { isHardShortcutBlocked } from '../components/overlay-stack';
import {
  createShortcutRegistry,
  type EditableTargetLike,
  type ShortcutHandler,
  type ShortcutKey,
  type ShortcutOptions,
} from './shortcut-registry';
import {
  SHORTCUT_DESCRIPTIONS,
  SHORTCUT_KEYS,
  ShortcutsContext,
  type ShortcutsContextValue,
} from './shortcuts-context';

export function KeyboardShortcutsProvider({ children }: { children: ReactNode }) {
  const [registry] = useState(() => createShortcutRegistry());

  // Single deduplicated global keydown listener shared across all registered shortcuts.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isHardShortcutBlocked()) {
        return;
      }
      registry.dispatch({
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        defaultPrevented: event.defaultPrevented,
        target: event.target as EditableTargetLike | null,
        preventDefault: () => {
          event.preventDefault();
        },
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [registry]);

  const register = useCallback(
    (key: ShortcutKey, handler: ShortcutHandler, options?: ShortcutOptions) =>
      registry.register(key, handler, options),
    [registry],
  );

  const value = useMemo<ShortcutsContextValue>(
    () => ({
      state: { activeKeys: SHORTCUT_KEYS },
      actions: { register },
      meta: { descriptions: SHORTCUT_DESCRIPTIONS },
    }),
    [register],
  );

  return <ShortcutsContext value={value}>{children}</ShortcutsContext>;
}

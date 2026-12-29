import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { themePreferenceSchema } from '../../shared/schema';
import {
  LOCAL_STATE_KEYS,
  UI_MIRROR_KEYS,
  readLocalState,
  safeReadStorageMirror,
  safeWriteStorageMirror,
  writeLocalState,
} from '../storage/local-state';
import { ThemeContext, type ThemeContextValue } from './theme-context';
import {
  THEME_COLOR_HEX,
  parseThemePreference,
  resolveTheme,
  type ThemePreference,
} from './theme-store';

const THEME_OPTIONS: readonly ThemePreference[] = ['system', 'light', 'dark'];
const DARK_QUERY = '(prefers-color-scheme: dark)';

function getSystemPrefersDark(): boolean {
  if (typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(DARK_QUERY).matches;
}

function applyThemeToDom(resolved: 'light' | 'dark'): void {
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', THEME_COLOR_HEX[resolved]);
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    parseThemePreference(safeReadStorageMirror(UI_MIRROR_KEYS.theme)),
  );
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(getSystemPrefersDark);

  const resolved = resolveTheme(preference, systemPrefersDark);

  useEffect(() => {
    applyThemeToDom(resolved);
  }, [resolved]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const media = window.matchMedia(DARK_QUERY);
    const onChange = (event: MediaQueryListEvent) => {
      setSystemPrefersDark(event.matches);
    };
    media.addEventListener('change', onChange);
    return () => {
      media.removeEventListener('change', onChange);
    };
  }, []);

  useEffect(() => {
    let active = true;
    void readLocalState(LOCAL_STATE_KEYS.themePreference, themePreferenceSchema).then((saved) => {
      if (!active || saved === null) {
        return;
      }
      safeWriteStorageMirror(UI_MIRROR_KEYS.theme, saved);
      setPreferenceState(saved);
    });
    return () => {
      active = false;
    };
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    safeWriteStorageMirror(UI_MIRROR_KEYS.theme, next);
    void writeLocalState(LOCAL_STATE_KEYS.themePreference, next).catch(() => {
      // Non-fatal: mirror remains updated.
    });
  }, []);

  const cyclePreference = useCallback(() => {
    setPreferenceState((current) => {
      const idx = THEME_OPTIONS.indexOf(current);
      const next = THEME_OPTIONS[(idx + 1) % THEME_OPTIONS.length] ?? 'system';
      safeWriteStorageMirror(UI_MIRROR_KEYS.theme, next);
      void writeLocalState(LOCAL_STATE_KEYS.themePreference, next).catch(() => {
        // Non-fatal: mirror remains updated.
      });
      return next;
    });
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      state: { preference, resolved },
      actions: { setPreference, cyclePreference },
      meta: { options: THEME_OPTIONS },
    }),
    [preference, resolved, setPreference, cyclePreference],
  );

  return <ThemeContext value={value}>{children}</ThemeContext>;
}

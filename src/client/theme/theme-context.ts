import { createContext, use } from 'react';
import type { ResolvedTheme, ThemePreference } from './theme-store';

export interface ThemeContextValue {
  state: {
    preference: ThemePreference;
    resolved: ResolvedTheme;
  };
  actions: {
    setPreference: (preference: ThemePreference) => void;
    cyclePreference: () => void;
  };
  meta: {
    options: readonly ThemePreference[];
  };
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

export function useTheme(): ThemeContextValue {
  const ctx = use(ThemeContext);
  if (ctx === null) {
    throw new Error('useTheme must be used within ThemeProvider.');
  }
  return ctx;
}

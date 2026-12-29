import type { ResolvedTheme } from '../../../theme/theme-store';
import { getFallbackChartTheme, type AnalyticsChartTheme } from './analytics-theme';

function readCssVar(styles: CSSStyleDeclaration | null, name: string, fallback: string): string {
  if (styles === null) {
    return fallback;
  }
  const value = styles.getPropertyValue(name).trim();
  return value.length > 0 ? value : fallback;
}

/**
 * Reads live theme tokens from `document.documentElement` CSS custom properties,
 * falling back cleanly during SSR or unit tests without DOM APIs.
 */
export function readAnalyticsChartTheme(resolved: ResolvedTheme): AnalyticsChartTheme {
  const base = getFallbackChartTheme(resolved);
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return base;
  }
  const styles = getComputedStyle(document.documentElement);
  return {
    ...base,
    textPrimary: readCssVar(styles, '--text-primary', base.textPrimary),
    textSecondary: readCssVar(styles, '--text-secondary', base.textSecondary),
    textMuted: readCssVar(styles, '--text-muted', base.textMuted),
    surfaceElevated: readCssVar(styles, '--surface-elevated', base.surfaceElevated),
    surfacePanel: readCssVar(styles, '--surface-panel', base.surfacePanel),
    borderSubtle: readCssVar(styles, '--border-subtle', base.borderSubtle),
    accent: readCssVar(styles, '--accent', base.accent),
    emerald: readCssVar(styles, '--status-emerald-fg', base.emerald),
    amber: readCssVar(styles, '--status-amber-fg', base.amber),
    rose: readCssVar(styles, '--status-rose-fg', base.rose),
    blue: readCssVar(styles, '--status-slate-fg', base.blue),
  };
}

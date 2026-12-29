import type { ResolvedTheme } from '../../../theme/theme-store';
import type { GoalBarTone } from '../analytics-types';

export interface AnalyticsChartTheme {
  readonly resolved: ResolvedTheme;
  readonly fontFamily: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly textMuted: string;
  readonly surfaceElevated: string;
  readonly surfacePanel: string;
  readonly borderSubtle: string;
  readonly gridLine: string;
  readonly accent: string;
  readonly emerald: string;
  readonly emeraldSoft: string;
  readonly amber: string;
  readonly amberSoft: string;
  readonly rose: string;
  readonly roseSoft: string;
  readonly blue: string;
  readonly blueSoft: string;
  readonly slate: string;
  readonly slateSoft: string;
  readonly tooltipBg: string;
  readonly tooltipFg: string;
  readonly tooltipBorder: string;
  readonly categoryPalette: readonly string[];
}

export const ANALYTICS_FONT_FAMILY =
  "system-ui, -apple-system, 'Segoe UI', 'Noto Sans Bengali', 'Nirmala UI', Roboto, sans-serif";

const LIGHT_FALLBACK: AnalyticsChartTheme = {
  resolved: 'light',
  fontFamily: ANALYTICS_FONT_FAMILY,
  textPrimary: '#0f172a',
  textSecondary: '#334155',
  textMuted: '#475569',
  surfaceElevated: '#ffffff',
  surfacePanel: '#f1f5f9',
  borderSubtle: '#e2e8f0',
  gridLine: 'rgba(148, 163, 184, 0.25)',
  accent: '#047857',
  emerald: '#059669',
  emeraldSoft: 'rgba(5, 150, 105, 0.2)',
  amber: '#d97706',
  amberSoft: 'rgba(217, 119, 6, 0.22)',
  rose: '#e11d48',
  roseSoft: 'rgba(225, 29, 72, 0.2)',
  blue: '#2563eb',
  blueSoft: 'rgba(37, 99, 235, 0.2)',
  slate: '#64748b',
  slateSoft: 'rgba(100, 116, 139, 0.2)',
  tooltipBg: '#0f172a',
  tooltipFg: '#f8fafc',
  tooltipBorder: '#334155',
  // Distinct lightness/hue progression tuned for light canvas backgrounds.
  categoryPalette: [
    '#047857',
    '#2563eb',
    '#d97706',
    '#e11d48',
    '#7c3aed',
    '#0891b2',
    '#65a30d',
    '#64748b',
  ],
};

const DARK_FALLBACK: AnalyticsChartTheme = {
  resolved: 'dark',
  fontFamily: ANALYTICS_FONT_FAMILY,
  textPrimary: '#f1f5f9',
  textSecondary: '#cbd5e1',
  textMuted: '#94a3b8',
  surfaceElevated: '#131c2e',
  surfacePanel: '#0f172a',
  borderSubtle: '#1e293b',
  gridLine: 'rgba(148, 163, 184, 0.16)',
  accent: '#10b981',
  emerald: '#34d399',
  emeraldSoft: 'rgba(52, 211, 153, 0.24)',
  amber: '#fbbf24',
  amberSoft: 'rgba(251, 191, 36, 0.24)',
  rose: '#fb7185',
  roseSoft: 'rgba(251, 113, 133, 0.24)',
  blue: '#60a5fa',
  blueSoft: 'rgba(96, 165, 250, 0.24)',
  slate: '#94a3b8',
  slateSoft: 'rgba(148, 163, 184, 0.22)',
  tooltipBg: '#0b1120',
  tooltipFg: '#f1f5f9',
  tooltipBorder: '#334155',
  // Distinct lightness/hue progression tuned for dark canvas backgrounds.
  categoryPalette: [
    '#34d399',
    '#60a5fa',
    '#fbbf24',
    '#fb7185',
    '#a78bfa',
    '#22d3ee',
    '#a3e635',
    '#94a3b8',
  ],
};

/**
 * Returns composed light or dark fallback palettes (pure, DOM-free for Node tests & SSR).
 */
export function getFallbackChartTheme(resolved: ResolvedTheme): AnalyticsChartTheme {
  return resolved === 'dark' ? DARK_FALLBACK : LIGHT_FALLBACK;
}

export function getGoalToneColor(theme: AnalyticsChartTheme, tone: GoalBarTone): string {
  switch (tone) {
    case 'emerald':
      return theme.emerald;
    case 'rose':
      return theme.rose;
    case 'blue':
      return theme.blue;
    case 'amber':
      return theme.amber;
    case 'slate':
      return theme.slate;
  }
}

export function getGoalToneSoftColor(theme: AnalyticsChartTheme, tone: GoalBarTone): string {
  switch (tone) {
    case 'emerald':
      return theme.emeraldSoft;
    case 'rose':
      return theme.roseSoft;
    case 'blue':
      return theme.blueSoft;
    case 'amber':
      return theme.amberSoft;
    case 'slate':
      return theme.slateSoft;
  }
}

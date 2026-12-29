/**
 * Shared Tailwind layout and surface tokens for FinPulse Bento grids.
 * Reused across Phase 9 (Home Dashboard & Savings Center) and Phase 10 (Analytics)
 * so spacing, borders, typography hierarchy, and responsive breakpoints stay cohesive.
 */
export const BENTO_STACK = 'space-y-5' as const;

export const BENTO_PULSE_GRID = 'grid grid-cols-1 gap-4 md:grid-cols-2' as const;

export const BENTO_LOWER_GRID = 'grid grid-cols-1 gap-4 lg:grid-cols-12' as const;

export const BENTO_WEALTH_GRID = 'grid grid-cols-1 gap-4 sm:grid-cols-3' as const;

export const BENTO_CARD =
  'min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5' as const;

export const BENTO_CARD_HERO =
  'min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5 sm:p-6' as const;

export const BENTO_SUBTLE_STRIP =
  'rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3.5 py-2.5' as const;

export const BENTO_DIVIDER_TOP = 'border-t border-[var(--border-subtle)] pt-3' as const;

export const BENTO_HEADING = 'text-sm font-semibold text-[var(--text-primary)]' as const;

export const BENTO_METRIC_HERO =
  'text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl' as const;

export const BENTO_METRIC_CARD = 'text-2xl font-semibold tracking-tight tabular-nums' as const;

export const BENTO_META = 'text-xs text-[var(--text-muted)]' as const;

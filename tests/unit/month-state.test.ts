import { describe, expect, it } from 'vitest';
import {
  applyMonthToSearch,
  formatMonthLabel,
  resolveInitialMonthKey,
  stepMonthKey,
} from '../../src/client/month/month-state.ts';

describe('Month Switcher state helpers', () => {
  it('wraps cleanly across year boundaries (Dec 2026 <-> Jan 2027)', () => {
    expect(stepMonthKey('2026-12', 1)).toBe('2027-01');
    expect(stepMonthKey('2027-01', -1)).toBe('2026-12');
    expect(formatMonthLabel('2026-12')).toBe('Dec 2026');
    expect(formatMonthLabel('2027-01')).toBe('Jan 2027');
  });

  it('resolves initial month in Asia/Dhaka timezone across UTC midnight rollover', () => {
    // 2026-12-31T18:05:00Z is 2027-01-01 00:05 in Asia/Dhaka (UTC+6).
    const rolloverUtc = new Date('2026-12-31T18:05:00.000Z');
    expect(resolveInitialMonthKey('', rolloverUtc, 'Asia/Dhaka')).toBe('2027-01');
    expect(resolveInitialMonthKey('?month=invalid', rolloverUtc, 'Asia/Dhaka')).toBe('2027-01');
    expect(resolveInitialMonthKey('?month=2026-13', rolloverUtc, 'Asia/Dhaka')).toBe('2027-01');
  });

  it('prefers valid ?month= query param and preserves unrelated params', () => {
    const now = new Date('2026-12-29T06:00:00.000Z');
    expect(resolveInitialMonthKey('?tab=history&month=2025-04', now, 'Asia/Dhaka')).toBe('2025-04');
    expect(applyMonthToSearch('?tab=history&month=2026-12', '2027-01')).toBe(
      '?tab=history&month=2027-01',
    );
  });
});

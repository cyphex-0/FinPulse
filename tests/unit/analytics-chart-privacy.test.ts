import type { Chart } from 'chart.js';
import { describe, expect, it, vi } from 'vitest';
import {
  drawMaskedDataLabels,
  formatMaskedTooltipLabel,
  formatValueAxisTick,
  resolveDataLabelText,
} from '../../src/client/features/analytics/charts/analytics-chart-utils';
import { getFallbackChartTheme } from '../../src/client/features/analytics/charts/analytics-theme';

describe('Phase 10 Chart.js Privacy Mask & SSR theme fallbacks', () => {
  it('masks Y-axis and X-axis tick callbacks strictly as **** when Privacy Mask is ON', () => {
    expect(formatValueAxisTick(12500, true)).toBe('****');
    expect(formatValueAxisTick(-500.5, true)).toBe('****');
    expect(formatValueAxisTick('0', true)).toBe('****');

    // Unmasked formats cleanly with manual ৳ prefix
    expect(formatValueAxisTick(12500, false)).toBe('৳12,500');
    expect(formatValueAxisTick(-500, false)).toBe('-৳500');
    expect(formatValueAxisTick(123456.75, false, { grouping: 'lakh_crore' })).toBe('৳1,23,456.75');
  });

  it('scrubs hover tooltips cleanly when Privacy Mask is ON and formats exact paisa when OFF', () => {
    const masked = formatMaskedTooltipLabel('Food', 123456, true, undefined, '(45%)');
    expect(masked).toBe('Food: ****');
    expect(masked).not.toContain('৳');
    expect(masked).not.toContain('1,234');
    expect(masked).not.toContain('45');
    expect(masked).not.toContain('%');

    const maskedNeg = formatMaskedTooltipLabel('Net Savings', -50000, true);
    expect(maskedNeg).toBe('Net Savings: ****');
    expect(maskedNeg).not.toContain('-');

    expect(formatMaskedTooltipLabel('Food', 123456, false, undefined, '(45%)')).toBe(
      'Food: ৳1,234.56 (45%)',
    );
    expect(formatMaskedTooltipLabel('Net Savings', -50000, false)).toBe('Net Savings: -৳500');
  });

  it('masks canvas bar data labels strictly as **** when Privacy Mask is ON', () => {
    expect(resolveDataLabelText(80000, true)).toBe('****');
    expect(resolveDataLabelText(-25000, true)).toBe('****');
    expect(resolveDataLabelText(80000, false)).toBe('৳800');
    expect(resolveDataLabelText(-25000, false)).toBe('-৳250');
  });

  it('provides composed light and dark fallback palettes cleanly in DOM-free Node tests', () => {
    const light = getFallbackChartTheme('light');
    const dark = getFallbackChartTheme('dark');
    expect(light.resolved).toBe('light');
    expect(dark.resolved).toBe('dark');
    expect(light.textPrimary).not.toBe(dark.textPrimary);
    expect(light.categoryPalette.length).toBeGreaterThanOrEqual(6);
    expect(dark.categoryPalette.length).toBeGreaterThanOrEqual(6);
  });

  it('fpMaskedDataLabels reads live chart.options (zero stale closures) and draws negative bars below barBase', () => {
    const fillText = vi.fn<(text: string, x: number, y: number) => void>();
    const noop = (): void => {};
    const ctx = {
      save: noop,
      restore: noop,
      fillText,
      font: '',
      fillStyle: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
    };

    const mockChart = {
      ctx,
      height: 240,
      width: 360,
      chartArea: { left: 40, right: 340, top: 24, bottom: 200 },
      options: {
        plugins: {
          fpMaskedDataLabels: {
            enabled: true,
            isMasked: false,
            labels: ['৳500', '-৳250'],
            textColor: '#0f172a',
            axis: 'x' as const,
          },
        },
      },
      getDatasetMeta: () => ({
        hidden: false,
        data: [
          { getProps: () => ({ x: 80, y: 70, base: 140 }) }, // positive (y < base)
          { getProps: () => ({ x: 180, y: 180, base: 140 }) }, // negative (y > base)
        ],
      }),
    } as unknown as Chart<'bar'>;

    // Draw 1: unmasked -> positive above (65), negative below (185)
    drawMaskedDataLabels(mockChart);
    expect(fillText).toHaveBeenNthCalledWith(1, '৳500', 80, 65);
    expect(fillText).toHaveBeenNthCalledWith(2, '-৳250', 180, 185);

    // Toggle Privacy Mask ON & dark theme color on SAME plugin instance (no re-register)
    fillText.mockClear();
    if (mockChart.options.plugins?.fpMaskedDataLabels !== undefined) {
      mockChart.options.plugins.fpMaskedDataLabels = {
        ...mockChart.options.plugins.fpMaskedDataLabels,
        isMasked: true,
        textColor: '#f1f5f9',
      };
    }
    drawMaskedDataLabels(mockChart);
    expect(ctx.fillStyle).toBe('#f1f5f9');
    expect(fillText).toHaveBeenNthCalledWith(1, '****', 80, 65);
    expect(fillText).toHaveBeenNthCalledWith(2, '****', 180, 185);
  });
});

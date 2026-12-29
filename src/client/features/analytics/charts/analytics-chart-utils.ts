import type { Chart, ChartType, Plugin } from 'chart.js';
import { formatBdt, type FormatBdtOptions } from '../../../../shared/format';
import type { Paisa } from '../../../../shared/money';
import { PRIVACY_MASK_TEXT } from '../../../privacy/privacy-store';
import { ANALYTICS_FONT_FAMILY } from './analytics-theme';

export interface MaskedDataLabelsOptions {
  readonly enabled?: boolean;
  readonly isMasked: boolean;
  readonly labels: readonly string[];
  readonly textColor: string;
  readonly axis?: 'x' | 'y';
  readonly fontFamily?: string;
}

declare module 'chart.js' {
  // Chart.js merges this interface across chart types; keep unused generic name intact.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface PluginOptionsByType<TType extends ChartType> {
    fpMaskedDataLabels?: MaskedDataLabelsOptions;
  }
}

export const ANALYTICS_MAX_DATA_LABELS = 8;

/**
 * Converts integer paisa to numeric Taka purely for Chart.js canvas geometry.
 * All rendered labels, ticks, and tooltips format back from exact integer paisa.
 */
export function paisaToChartTaka(paisa: Paisa): number {
  return paisa / 100;
}

/**
 * Pure value-axis tick formatter shared by Y-axis (vertical charts) and X-axis
 * (horizontal bar charts). Strictly returns `'****'` whenever Privacy Mask is ON.
 */
export function formatValueAxisTick(
  tickValue: number | string,
  isMasked: boolean,
  formatOptions?: FormatBdtOptions,
): string {
  if (isMasked) {
    return PRIVACY_MASK_TEXT;
  }
  const numeric = typeof tickValue === 'number' ? tickValue : Number(tickValue);
  if (!Number.isFinite(numeric)) {
    return '';
  }
  const paisa = Math.round(numeric * 100);
  return formatBdt(paisa, formatOptions);
}

/**
 * Pure Chart.js tick callback factory bound to Privacy Mask & BDT format options.
 */
export function createValueAxisTickFormatter(
  isMasked: boolean,
  formatOptions?: FormatBdtOptions,
): (tickValue: number | string) => string {
  return (tickValue: number | string) => formatValueAxisTick(tickValue, isMasked, formatOptions);
}

/**
 * Pure tooltip line formatter reading exact integer `paisa` when available.
 * When Privacy Mask is ON, strictly outputs `<label>: ****` with zero digits,
 * currency symbols, signs, or proportional percentages.
 */
export function formatMaskedTooltipLabel(
  seriesLabel: string,
  exactPaisa: Paisa,
  isMasked: boolean,
  formatOptions?: FormatBdtOptions,
  extraSuffix?: string,
): string {
  if (isMasked) {
    return seriesLabel.length > 0 ? `${seriesLabel}: ${PRIVACY_MASK_TEXT}` : PRIVACY_MASK_TEXT;
  }
  const formatted = formatBdt(exactPaisa, formatOptions);
  const suffix = extraSuffix !== undefined && extraSuffix.length > 0 ? ` ${extraSuffix}` : '';
  return seriesLabel.length > 0 ? `${seriesLabel}: ${formatted}${suffix}` : `${formatted}${suffix}`;
}

/**
 * Resolves the bar data-label string for a given index (strictly `'****'` when masked).
 */
export function resolveDataLabelText(
  paisa: Paisa,
  isMasked: boolean,
  formatOptions?: FormatBdtOptions,
): string {
  if (isMasked) {
    return PRIVACY_MASK_TEXT;
  }
  return formatBdt(paisa, formatOptions);
}

/**
 * Local zero-dependency Chart.js plugin for low-density bar data labels.
 * Reads all state live from `chart.options.plugins.fpMaskedDataLabels` on every draw
 * so Privacy Mask (`P`) and Light/Dark theme toggles NEVER hit stale closures.
 * Positions negative vertical bar labels cleanly below the bar within canvas bounds.
 */
export function drawMaskedDataLabels(chart: Chart<'bar'>): void {
  const pluginOpts = chart.options.plugins?.fpMaskedDataLabels;
  if (pluginOpts === undefined || pluginOpts.enabled === false) {
    return;
  }
  const labels = pluginOpts.labels;
  const textColor = pluginOpts.textColor;
  if (
    labels === undefined ||
    textColor === undefined ||
    labels.length === 0 ||
    labels.length > ANALYTICS_MAX_DATA_LABELS
  ) {
    return;
  }
  const meta = chart.getDatasetMeta(0);
  if (meta.hidden || meta.data.length === 0) {
    return;
  }
  const { ctx, chartArea } = chart;
  const isHorizontal = pluginOpts.axis === 'y';

  ctx.save();
  ctx.font = `600 11px ${pluginOpts.fontFamily ?? ANALYTICS_FONT_FAMILY}`;
  ctx.fillStyle = textColor;

  for (let i = 0; i < meta.data.length; i += 1) {
    const element = meta.data[i];
    const text = pluginOpts.isMasked ? PRIVACY_MASK_TEXT : labels[i];
    if (element === undefined || text === undefined || text.length === 0) {
      continue;
    }

    const barProps = element.getProps(['x', 'y', 'base'], true) as {
      x?: number;
      y?: number;
      base?: number;
    };
    const barX = barProps.x;
    const barY = barProps.y;
    const barBase = barProps.base;
    if (barX === undefined || barY === undefined || barBase === undefined) {
      continue;
    }

    if (isHorizontal) {
      const isNegative = barX < barBase;
      ctx.textAlign = isNegative ? 'right' : 'left';
      ctx.textBaseline = 'middle';
      const drawX = isNegative
        ? Math.max(chartArea.left + 4, barX - 6)
        : Math.min(chart.width - 4, barX + 6);
      ctx.fillText(text, drawX, barY);
    } else {
      // Canvas Y increases downward: negative bars extend below `barBase` (`barY > barBase`).
      const isNegative = barY > barBase;
      ctx.textAlign = 'center';
      if (isNegative) {
        ctx.textBaseline = 'top';
        const drawY = Math.min(chart.height - 14, barY + 5);
        ctx.fillText(text, barX, drawY);
      } else {
        ctx.textBaseline = 'bottom';
        const drawY = Math.max(12, barY - 5);
        ctx.fillText(text, barX, drawY);
      }
    }
  }

  ctx.restore();
}

export const fpMaskedDataLabelsPlugin: Plugin<'bar'> = {
  id: 'fpMaskedDataLabels',
  afterDatasetsDraw: drawMaskedDataLabels,
};

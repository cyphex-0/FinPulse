import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';
import { fpMaskedDataLabelsPlugin } from './analytics-chart-utils';

let registered = false;

/**
 * Tree-shaken Chart.js v4 registration isolated inside the lazy Analytics chunk.
 * Executed idempotently once before any chart canvas mounts.
 */
export function ensureChartsRegistered(): void {
  if (registered) {
    return;
  }
  ChartJS.register(
    ArcElement,
    BarController,
    BarElement,
    LineController,
    LineElement,
    PointElement,
    CategoryScale,
    LinearScale,
    Tooltip,
    Legend,
    Filler,
    fpMaskedDataLabelsPlugin,
  );
  registered = true;
}

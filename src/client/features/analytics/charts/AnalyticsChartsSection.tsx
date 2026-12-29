import { useMemo } from 'react';
import { BENTO_PULSE_GRID, BENTO_STACK } from '../../../components/bento-tokens';
import { useTheme } from '../../../theme/theme-context';
import type { AnalyticsViewModel, DrillDownKey, TrendWindow } from '../analytics-types';
import { readAnalyticsChartTheme } from './readAnalyticsChartTheme';
import { CashflowGroupedBarChart } from './CashflowGroupedBarChart';
import { CategoryDonutChart } from './CategoryDonutChart';
import { DailySpendingChart } from './DailySpendingChart';
import { GoalNeutralizationChart } from './GoalNeutralizationChart';
import { MultiMonthTrendCharts } from './MultiMonthTrendCharts';
import { ensureChartsRegistered } from './registerCharts';
import { WalletSpendingChart } from './WalletSpendingChart';

// Execute tree-shaken Chart.js registration once when this lazy chunk loads.
ensureChartsRegistered();

export interface AnalyticsChartsSectionProps {
  vm: AnalyticsViewModel;
  trendWindow: TrendWindow;
  activeParentId: string | null;
  selectedKey: DrillDownKey | null;
  onSelectParent: (parentId: string | null) => void;
  onDrillDown: (key: DrillDownKey) => void;
}

/**
 * Sole dynamic-import entry point isolating `chart.js` and `react-chartjs-2`
 * from the initial Home critical path while Workbox precaches this chunk for
 * 100% offline execution.
 */
export function AnalyticsChartsSection({
  vm,
  trendWindow,
  activeParentId,
  selectedKey,
  onSelectParent,
  onDrillDown,
}: AnalyticsChartsSectionProps) {
  const {
    state: { resolved },
  } = useTheme();
  const theme = useMemo(() => readAnalyticsChartTheme(resolved), [resolved]);
  const trendPoints = trendWindow === 12 ? vm.trend12M : vm.trend6M;

  return (
    <div className={BENTO_STACK}>
      {!vm.isMonthEmpty ? (
        <>
          <div className={BENTO_PULSE_GRID}>
            <CategoryDonutChart
              categoryBreakdown={vm.categoryBreakdown}
              activeParentId={activeParentId}
              selectedKey={selectedKey}
              theme={theme}
              onSelectParent={onSelectParent}
              onDrillDown={onDrillDown}
            />
            <DailySpendingChart
              dailyTrend={vm.dailyTrend}
              referenceLabel={vm.dailyReferenceLabel}
              referenceLinePaisa={vm.dailyReferenceLinePaisa}
              spikeDays={vm.spikeDays}
              selectedKey={selectedKey}
              theme={theme}
              onDrillDown={onDrillDown}
            />
          </div>

          <div className={BENTO_PULSE_GRID}>
            <CashflowGroupedBarChart
              monthKey={vm.monthKey}
              bars={vm.cashflowBars}
              offBudgetIncomePaisa={vm.kpis.offBudgetIncomePaisa}
              selectedKey={selectedKey}
              theme={theme}
              onDrillDown={onDrillDown}
            />
            <WalletSpendingChart
              walletSpending={vm.walletSpending}
              selectedKey={selectedKey}
              theme={theme}
              onDrillDown={onDrillDown}
            />
          </div>
        </>
      ) : null}

      <GoalNeutralizationChart
        points={trendPoints}
        windowMonths={trendWindow}
        selectedKey={selectedKey}
        theme={theme}
        onDrillDown={onDrillDown}
      />

      <MultiMonthTrendCharts points={trendPoints} windowMonths={trendWindow} theme={theme} />
    </div>
  );
}

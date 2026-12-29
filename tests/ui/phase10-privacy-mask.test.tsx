import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  buildAnalyticsViewModel,
  resolveDrillDownSelection,
  selectDrillDownRows,
} from '../../src/client/features/analytics/analytics-adapter';
import { AnalyticsDrillDownPanel } from '../../src/client/features/analytics/AnalyticsDrillDownPanel';
import { AnalyticsKpiStrip } from '../../src/client/features/analytics/AnalyticsKpiStrip';
import { WasteDetectorSection } from '../../src/client/features/analytics/WasteDetectorSection';
import { buildHistorySearchIndex } from '../../src/client/features/history/history-filter';
import {
  QuickAddContext,
  type QuickAddContextValue,
} from '../../src/client/features/transactions/quick-add-context';
import {
  UndoToastContext,
  type UndoToastContextValue,
} from '../../src/client/features/transactions/undo-toast-context';
import {
  PrivacyMaskContext,
  type PrivacyMaskContextValue,
} from '../../src/client/privacy/privacy-context';
import {
  makeCategory,
  makeSnapshot,
  makeSplit,
  makeTx,
  makeWallet,
} from '../unit/accounting-fixtures';

const MASKED_CTX: PrivacyMaskContextValue = {
  state: { isMasked: true },
  actions: { toggle: () => {}, setMasked: () => {} },
  meta: { maskPlaceholder: '****' },
};

const STUB_QUICK_ADD: QuickAddContextValue = {
  state: { mode: { kind: 'closed' } },
  actions: { openNewExpense: () => {}, openEditTransaction: () => {}, closeQuickAdd: () => {} },
};

const STUB_UNDO: UndoToastContextValue = {
  showUndoToast: () => {},
  dismissToast: () => {},
};

function renderMasked(node: React.ReactElement): string {
  return renderToStaticMarkup(
    <PrivacyMaskContext value={MASKED_CTX}>
      <QuickAddContext value={STUB_QUICK_ADD}>
        <UndoToastContext value={STUB_UNDO}>{node}</UndoToastContext>
      </QuickAddContext>
    </PrivacyMaskContext>,
  );
}

describe('Phase 10 Privacy Mask SSR audit', () => {
  const cash = makeWallet({
    id: 'w-cash',
    name: 'মানিব্যাগ',
    isOnBudget: true,
    openingBalancePaisa: 123456, // ৳1,234.56
    openingEffectiveDate: '2026-11-01',
  });
  const savings = makeWallet({
    id: 'w-sav',
    name: 'Savings',
    isOnBudget: false,
    containerType: 'savings',
    openingBalancePaisa: 4700000, // ৳47,000
    openingEffectiveDate: '2026-11-01',
  });
  const p = makeCategory({ id: 'p-e', name: 'General', role: 'expense' });
  const sFood = makeCategory({
    id: 's-food',
    name: 'Food',
    parentId: 'p-e',
    role: 'expense',
    monthlyCapPaisa: 50000,
  });
  const sSnacks = makeCategory({
    id: 's-snacks',
    name: 'Snacks',
    parentId: 'p-e',
    role: 'expense',
  });
  const pInc = makeCategory({ id: 'p-i', name: 'Income', role: 'income' });
  const sSal = makeCategory({ id: 's-sal', name: 'Salary', parentId: 'p-i', role: 'income' });

  const snapshot = makeSnapshot({
    wallets: [cash, savings],
    categories: [p, sFood, sSnacks, pInc, sSal],
    transactions: [
      makeTx({
        id: 't-nov-exp',
        kind: 'expense',
        date: '2026-11-10',
        totalAmountPaisa: 88800, // ৳888 (creates non-zero MoM badge!)
        walletId: 'w-cash',
        subCategoryId: 's-food',
      }),
      makeTx({
        id: 't-dec-inc-off',
        kind: 'income',
        date: '2026-12-01',
        totalAmountPaisa: 345600, // ৳3,456
        walletId: 'w-sav',
        subCategoryId: 's-sal',
      }),
      makeTx({
        id: 't-dec-split',
        kind: 'expense',
        date: '2026-12-05',
        totalAmountPaisa: 77700, // ৳777 split (600 Food + 177 Snacks)
        walletId: 'w-cash',
        subCategoryId: null,
        isSplit: true,
        note: 'Big Groceries',
      }),
      makeTx({
        id: 't-dec-want',
        kind: 'expense',
        date: '2026-12-06',
        totalAmountPaisa: 4000, // ৳40
        walletId: 'w-cash',
        subCategoryId: 's-snacks',
        necessity: 'want',
        note: 'Coffee',
      }),
    ],
    transactionSplits: [
      makeSplit({
        id: 'sp-a',
        transactionId: 't-dec-split',
        subCategoryId: 's-food',
        amountPaisa: 60000,
        necessity: 'essential',
      }),
      makeSplit({
        id: 'sp-b',
        transactionId: 't-dec-split',
        subCategoryId: 's-snacks',
        amountPaisa: 17700,
        necessity: 'want',
      }),
    ],
  });

  const vm = buildAnalyticsViewModel(snapshot, '2026-12', '2026-12-15');
  const index = buildHistorySearchIndex(snapshot);
  const categoryNameById = new Map(snapshot.categories.map((c) => [c.id, c.name]));
  const txById = new Map(snapshot.transactions.map((t) => [t.id, t]));

  const FORBIDDEN = [
    '৳',
    '1,234',
    '3,456',
    '47,000',
    '888',
    '817',
    '777',
    '600',
    '177',
    '500',
    '346',
    '100%',
    '73.4%',
    '26.6%',
    'lower than last month',
    'higher than last month',
  ];

  function assertMaskedClean(html: string, label: string): void {
    expect(html, `${label} should render ****`).toContain('****');
    for (const token of FORBIDDEN) {
      expect(html, `${label} leaked "${token}"`).not.toContain(token);
    }
  }

  it('masks AnalyticsKpiStrip including Savings Rate % and MoM badge %', () => {
    const html = renderMasked(<AnalyticsKpiStrip kpis={vm.kpis} />);
    assertMaskedClean(html, 'AnalyticsKpiStrip');
    expect(html).toContain('MoM: ****');
    // Check no negative sign tone or raw rate leaked
    expect(html).not.toContain('status-emerald-fg');
    expect(html).not.toContain('status-rose-fg');
  });

  it('masks WasteDetectorSection including Essential/Want %, Micro-Leakage, Overspend Callout, and Top 5', () => {
    const html = renderMasked(
      <WasteDetectorSection
        vm={vm}
        categoryNameById={categoryNameById}
        selectedKey={null}
        onDrillDown={() => {}}
        onEditExpense={() => {}}
      />,
    );
    assertMaskedClean(html, 'WasteDetectorSection');
    // Essential/Want share bar uses neutral 50/50 split when masked (zero proportional clue)
    expect(html).toContain('width:50%');
    // Threshold input placeholder / value should not render ৳ symbol in label when unmasked vs masked:
    // Note: displayedThresholdText is user config input value; numeric threshold in subtitle uses MoneyAmount (****).
  });

  it('masks AnalyticsDrillDownPanel slice total, split reconciliation note, and TransactionRow', () => {
    const resolved = resolveDrillDownSelection(
      { kind: 'category_sub', parentId: 'p-e', subCategoryId: 's-food' },
      vm,
      txById,
    );
    expect(resolved).not.toBeNull();
    const rows = selectDrillDownRows(resolved?.transactionIds ?? [], index);
    if (resolved !== null) {
      const html = renderMasked(
        <AnalyticsDrillDownPanel
          resolved={resolved}
          rows={rows}
          categoryNameById={categoryNameById}
          onClose={() => {}}
        />,
      );
      assertMaskedClean(html, 'AnalyticsDrillDownPanel');
    }
  });
});

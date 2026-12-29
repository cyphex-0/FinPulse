import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildHomeDashboardViewModel } from '../../src/client/features/dashboard/dashboard-view-model';
import { HeroBreakdownContent } from '../../src/client/features/dashboard/HeroBreakdownDrawer';
import { HeroCard } from '../../src/client/features/dashboard/HeroCard';
import { MonthlySavingsCard } from '../../src/client/features/dashboard/MonthlySavingsCard';
import { EmergencyRunwayCard } from '../../src/client/features/savings/EmergencyRunwayCard';
import { buildSavingsCenterViewModel } from '../../src/client/features/savings/savings-service';
import { SavingsLedgerSection } from '../../src/client/features/savings/SavingsLedgerSection';
import { SinkingFundAllocationPreview } from '../../src/client/features/savings/SinkingFundDrawer';
import { SinkingFundsSection } from '../../src/client/features/savings/SinkingFundsSection';
import { WealthHeader } from '../../src/client/features/savings/WealthHeader';
import { WithdrawalTransparencyCard } from '../../src/client/features/savings/WithdrawalTransparencyCard';
import {
  PrivacyMaskContext,
  type PrivacyMaskContextValue,
} from '../../src/client/privacy/privacy-context';
import {
  SHORTCUT_DESCRIPTIONS,
  ShortcutsContext,
  type ShortcutsContextValue,
} from '../../src/client/shortcuts/shortcuts-context';
import {
  makeCategory,
  makeMonthlyGoal,
  makeOccurrence,
  makeRule,
  makeSavingsGoal,
  makeSnapshot,
  makeTx,
  makeWallet,
} from '../unit/accounting-fixtures';

const MASKED_CTX: PrivacyMaskContextValue = {
  state: { isMasked: true },
  actions: { toggle: () => {}, setMasked: () => {} },
  meta: { maskPlaceholder: '****' },
};

const STUB_SHORTCUTS_CTX: ShortcutsContextValue = {
  state: { activeKeys: [] },
  actions: { register: () => () => {} },
  meta: { descriptions: SHORTCUT_DESCRIPTIONS },
};

function renderMasked(node: React.ReactElement): string {
  return renderToStaticMarkup(
    <ShortcutsContext value={STUB_SHORTCUTS_CTX}>
      <PrivacyMaskContext value={MASKED_CTX}>{node}</PrivacyMaskContext>
    </ShortcutsContext>,
  );
}

describe('Phase 9 Privacy Mask SSR audit', () => {
  const cash = makeWallet({
    id: 'w-cash',
    name: 'মানিব্যাগ',
    isOnBudget: true,
    openingBalancePaisa: 123456, // ৳1,234.56
    openingEffectiveDate: '2026-11-01',
  });
  const savings = makeWallet({
    id: 'w-sav',
    name: 'Liquid Savings',
    isOnBudget: false,
    containerType: 'savings',
    openingBalancePaisa: 4700000, // ৳47,000
    openingEffectiveDate: '2026-11-01',
  });
  const invest = makeWallet({
    id: 'w-inv',
    name: 'DPS',
    isOnBudget: false,
    containerType: 'investment',
    openingBalancePaisa: 1950000, // ৳19,500
    openingEffectiveDate: '2026-11-01',
  });
  const goal = makeSavingsGoal({
    id: 'g-1',
    name: 'Emergency Fund',
    targetAmountPaisa: 6000000, // ৳60,000
    allocatedAmountPaisa: 5200000, // ৳52,000 (over-allocated!)
    targetDate: '2027-06-30',
  });
  const snapshot = makeSnapshot({
    wallets: [cash, savings, invest],
    categories: [
      makeCategory({ id: 'p-e', name: 'General', role: 'expense' }),
      makeCategory({ id: 's-e', name: 'Food', parentId: 'p-e', role: 'expense' }),
      makeCategory({ id: 'p-i', name: 'Income', role: 'income' }),
      makeCategory({ id: 's-i', name: 'Tuition', parentId: 'p-i', role: 'income' }),
    ],
    transactions: [
      makeTx({
        id: 't-nov',
        kind: 'expense',
        date: '2026-11-10',
        totalAmountPaisa: 88800, // ৳888
        walletId: 'w-cash',
        subCategoryId: 's-e',
        necessity: 'essential',
      }),
      makeTx({
        id: 't-inc-off',
        kind: 'income',
        date: '2026-12-03',
        totalAmountPaisa: 345600, // ৳3,456
        walletId: 'w-sav',
        subCategoryId: 's-i',
      }),
      makeTx({
        id: 't-w',
        kind: 'transfer',
        date: '2026-12-05',
        totalAmountPaisa: 77700, // ৳777
        walletId: 'w-sav',
        targetWalletId: 'w-cash',
      }),
    ],
    recurringRules: [
      makeRule({
        id: 'r-1',
        title: 'Rent',
        amountPaisa: 222200, // ৳2,222 -> negative Safe to Spend!
        subCategoryId: 's-e',
        defaultWalletId: 'w-cash',
        frequency: 'monthly',
        dueDay: 10,
        anchorDate: '2026-12-10',
      }),
    ],
    recurringOccurrences: [
      makeOccurrence({
        id: 'o-1',
        ruleId: 'r-1',
        cycleKey: '2026-12',
        scheduledDate: '2026-12-10',
        status: 'pending',
      }),
    ],
    monthlyGoals: [
      makeMonthlyGoal({ id: 'mg-1', monthKey: '2026-12', savingsTargetPaisa: 500000 }),
    ],
    savingsGoals: [goal],
  });

  const homeVm = buildHomeDashboardViewModel(snapshot, '2026-12', '2026-12-15');
  const savingsVm = buildSavingsCenterViewModel(snapshot, '2026-12', '2026-12-15');

  const FORBIDDEN_SUBSTRINGS = [
    '৳',
    '1,234',
    '47,000',
    '19,500',
    '60,000',
    '52,000',
    '3,456',
    '2,222',
    '5,000',
    '888',
    '777',
    '66,500',
    '1,123',
    '-৳',
    'Amount hidden" aria-label="-',
  ];

  function assertMaskedClean(html: string, label: string): void {
    expect(html, `${label} should render ****`).toContain('****');
    for (const forbidden of FORBIDDEN_SUBSTRINGS) {
      expect(html, `${label} leaked "${forbidden}"`).not.toContain(forbidden);
    }
  }

  it('masks Hero, Breakdown, Wallet Pills, and Monthly Savings Card', () => {
    assertMaskedClean(
      renderMasked(
        <HeroCard
          monthLabel="Dec 2026"
          hero={homeVm.hero}
          walletPills={homeVm.walletPills}
          onOpenBreakdown={() => {}}
          onAddMoney={() => {}}
          onTransfer={() => {}}
          onOpenWallets={() => {}}
        />,
      ),
      'HeroCard',
    );

    const breakdownHtml = renderMasked(
      <HeroBreakdownContent breakdown={homeVm.breakdown} monthLabel="Dec 2026" />,
    );
    assertMaskedClean(breakdownHtml, 'HeroBreakdownContent');
    expect(breakdownHtml).not.toContain('Net Transfers from Off-Budget');

    assertMaskedClean(
      renderMasked(
        <MonthlySavingsCard
          monthLabel="Dec 2026"
          savings={homeVm.pulseSavings}
          showAllTimeSavings
          onOpenSavingsCenter={() => {}}
        />,
      ),
      'MonthlySavingsCard',
    );
  });

  it('masks Wealth Header, Withdrawal Transparency, Runway, Sinking Funds, Drawer Preview, and Savings Ledger', () => {
    assertMaskedClean(
      renderMasked(
        <WealthHeader wealth={savingsVm.wealth} conservation={savingsVm.conservation} />,
      ),
      'WealthHeader',
    );
    assertMaskedClean(
      renderMasked(
        <WithdrawalTransparencyCard
          monthLabel="Dec 2026"
          transparency={savingsVm.transparency}
          canTransfer
          onTransfer={() => {}}
        />,
      ),
      'WithdrawalTransparencyCard',
    );
    assertMaskedClean(
      renderMasked(<EmergencyRunwayCard runway={savingsVm.runway} />),
      'EmergencyRunwayCard',
    );
    assertMaskedClean(
      renderMasked(<SinkingFundsSection sinkingFunds={savingsVm.sinkingFunds} allGoals={[goal]} />),
      'SinkingFundsSection',
    );
    assertMaskedClean(
      renderMasked(
        <SinkingFundAllocationPreview
          liquidSavingsBalancePaisa={4700000}
          currentTotalAllocatedPaisa={5200000}
          originalGoal={goal}
          draftAllocatedPaisa={5500000}
        />,
      ),
      'SinkingFundAllocationPreview',
    );
    assertMaskedClean(
      renderMasked(
        <SavingsLedgerSection rowsDesc={savingsVm.savingsLedgerDesc} activeMonthKey="2026-12" />,
      ),
      'SavingsLedgerSection',
    );
  });
});

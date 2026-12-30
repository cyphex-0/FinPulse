import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AccountingSnapshot } from '../../src/shared/accounting/types';
import { AuthContext, type AuthContextValue } from '../../src/client/auth/auth-context';
import { CategoriesView } from '../../src/client/features/categories/CategoriesView';
import { DriveBackupPanel } from '../../src/client/features/drive/DriveBackupPanel';
import { GoalAlertCard } from '../../src/client/features/goals/GoalAlertCard';
import { buildHistorySearchIndex } from '../../src/client/features/history/history-filter';
import { IncomeDrawerContext } from '../../src/client/features/income/income-context';
import { OnboardingContext } from '../../src/client/features/onboarding/onboarding-context';
import { EmergencyRunwayCard } from '../../src/client/features/savings/EmergencyRunwayCard';
import { SinkingFundAllocationPreview } from '../../src/client/features/savings/SinkingFundDrawer';
import { SinkingFundsSection } from '../../src/client/features/savings/SinkingFundsSection';
import { TransactionRow } from '../../src/client/features/transactions/TransactionRow';
import { UndoToastContext } from '../../src/client/features/transactions/undo-toast-context';
import { TransferDrawerContext } from '../../src/client/features/transfers/transfer-context';
import { TuitionBoardView } from '../../src/client/features/tuition/TuitionBoardView';
import { WalletsView } from '../../src/client/features/wallets/WalletsView';
import { MonthContext, type MonthContextValue } from '../../src/client/month/month-context';
import {
  PreferencesContext,
  type PreferencesContextValue,
} from '../../src/client/preferences/preferences-context';
import {
  PrivacyMaskContext,
  type PrivacyMaskContextValue,
} from '../../src/client/privacy/privacy-context';
import {
  SHORTCUT_DESCRIPTIONS,
  ShortcutsContext,
  type ShortcutsContextValue,
} from '../../src/client/shortcuts/shortcuts-context';
import { SyncContext, type SyncContextValue } from '../../src/client/sync/sync-context';
import {
  makeCategory,
  makeMonthlyGoal,
  makeReallocation,
  makeSavingsGoal,
  makeSnapshot,
  makeStudent,
  makeTx,
  makeWallet,
} from '../unit/accounting-fixtures';

const mockSnapshotState = vi.hoisted(() => ({
  data: null as AccountingSnapshot | null,
}));

vi.mock('../../src/client/hooks/useFinPulseData', () => ({
  useAccountingSnapshot: () => ({
    data: mockSnapshotState.data,
    isLoaded: true,
  }),
}));

const MASKED_CTX: PrivacyMaskContextValue = {
  state: { isMasked: true },
  actions: { toggle: () => {}, setMasked: () => {} },
  meta: { maskPlaceholder: '****' },
};

const MONTH_CTX: MonthContextValue = {
  state: { monthKey: '2026-12', monthLabel: 'Dec 2026', isCurrentMonth: true },
  actions: {
    setMonthKey: () => {},
    goPrevMonth: () => {},
    goNextMonth: () => {},
    goToCurrentMonth: () => {},
  },
  meta: { timeZone: 'Asia/Dhaka', currentMonthKey: '2026-12' },
};

const PREFS_CTX: PreferencesContextValue = {
  preferences: null,
  hasSyncedPreferences: false,
  formatOptions: { symbol: '৳', grouping: 'western', hideWholeDecimals: true },
  timeZone: 'Asia/Dhaka',
  todayLocalDate: '2026-12-30',
  localTimeHHMM: '14:00',
  nowMs: Date.parse('2026-12-30T08:00:00.000Z'),
};

const AUTH_CTX: AuthContextValue = {
  state: {
    status: 'authenticated',
    profile: {
      email: 'owner@example.invalid',
      displayName: 'Owner',
      pictureUrl: null,
      signedInOnce: true,
    },
    isOnline: true,
    isSubmitting: false,
    isSigningOut: false,
    error: null,
  },
  actions: {
    signInWithGoogleIdToken: () => Promise.resolve({ ok: true }),
    signOut: () => Promise.resolve({ ok: true }),
    refreshSession: () => Promise.resolve(),
    clearError: () => {},
    continueOffline: () => {},
    markSessionExpired: () => {},
  },
  meta: { hasCachedSession: true, canAccessLocalApp: true },
};

const SYNC_CTX: SyncContextValue = {
  snapshot: {
    status: 'synced',
    pendingCount: 0,
    detailText: 'Synced',
    isOnline: true,
    isSyncing: false,
    isDebouncing: false,
    authPaused: false,
    lastSyncedAt: '2026-12-30T08:00:00.000Z',
    lastSyncedSeq: 1,
    errorKind: null,
    errorMessage: null,
    rejectedCount: 0,
    bootstrap: {
      completed: true,
      isBootstrapping: false,
      fetchedCount: 0,
      currentTable: null,
    },
  },
  actions: {
    syncNow: () => Promise.resolve(),
    refreshState: () => Promise.resolve(SYNC_CTX.snapshot),
  },
};

const STUB_SHORTCUTS_CTX: ShortcutsContextValue = {
  state: { activeKeys: [] },
  actions: { register: () => () => {} },
  meta: { descriptions: SHORTCUT_DESCRIPTIONS },
};

function renderWithProviders(node: React.ReactElement): string {
  return renderToStaticMarkup(
    <ShortcutsContext value={STUB_SHORTCUTS_CTX}>
      <AuthContext value={AUTH_CTX}>
        <SyncContext value={SYNC_CTX}>
          <PreferencesContext value={PREFS_CTX}>
            <PrivacyMaskContext value={MASKED_CTX}>
              <MonthContext value={MONTH_CTX}>
                <OnboardingContext value={{ openOnboarding: () => {} }}>
                  <UndoToastContext value={{ showUndoToast: () => {}, dismissToast: () => {} }}>
                    <TransferDrawerContext
                      value={{
                        mode: { kind: 'closed' },
                        openNewTransfer: () => {},
                        openEditTransfer: () => {},
                        closeTransfer: () => {},
                      }}
                    >
                      <IncomeDrawerContext
                        value={{
                          state: { mode: { kind: 'closed' } },
                          actions: {
                            openNewIncome: () => {},
                            openMarkTuitionPaid: () => {},
                            closeIncomeDrawer: () => {},
                          },
                        }}
                      >
                        {node}
                      </IncomeDrawerContext>
                    </TransferDrawerContext>
                  </UndoToastContext>
                </OnboardingContext>
              </MonthContext>
            </PrivacyMaskContext>
          </PreferencesContext>
        </SyncContext>
      </AuthContext>
    </ShortcutsContext>,
  );
}

describe('Phase 12 Privacy Mask SSR regression fixes', () => {
  const wallet = makeWallet({
    id: 'w-cash',
    name: 'মানিব্যাগ',
    isOnBudget: true,
    openingBalancePaisa: -25000, // -৳250 negative balance!
    openingEffectiveDate: '2026-12-01',
  });
  const parentExp = makeCategory({ id: 'p-e', name: 'General', role: 'expense' });
  const subFood = makeCategory({
    id: 's-food',
    name: 'Food',
    parentId: 'p-e',
    role: 'expense',
    monthlyCapPaisa: 50000, // ৳500 (overspent by ৳350!)
  });
  const subBills = makeCategory({
    id: 's-bills',
    name: 'Bills',
    parentId: 'p-e',
    role: 'expense',
    monthlyCapPaisa: 60000,
  });
  const parentInc = makeCategory({ id: 'p-i', name: 'Income', role: 'income' });
  const subTuition = makeCategory({
    id: 's-tui',
    name: 'Tuition',
    parentId: 'p-i',
    role: 'income',
  });
  const student = makeStudent({
    id: 'st-1',
    name: 'Rafiq',
    monthlyFeePaisa: 500000, // ৳5,000
    expectedSalaryDay: 10,
    defaultWalletId: 'w-cash',
  });
  const overAllocatedGoal = makeSavingsGoal({
    id: 'sg-1',
    name: 'Laptop Fund',
    targetAmountPaisa: 500000,
    allocatedAmountPaisa: 200000, // Over liquid savings (৳0)
  });
  const snapshot = makeSnapshot({
    wallets: [wallet],
    categories: [parentExp, subFood, subBills, parentInc, subTuition],
    tuitionStudents: [student],
    savingsGoals: [overAllocatedGoal],
    categoryReallocations: [
      makeReallocation({
        id: 'realloc-1',
        monthKey: '2026-12',
        fromSubCategoryId: 's-bills',
        toSubCategoryId: 's-food',
        amountPaisa: 10000,
      }),
    ],
    transactions: [
      makeTx({
        id: 't-exp',
        kind: 'expense',
        date: '2026-12-05',
        totalAmountPaisa: 85000, // ৳850 (85% of ৳1,000 -> early warning!)
        walletId: 'w-cash',
        subCategoryId: 's-food',
      }),
      makeTx({
        id: 't-tui',
        kind: 'income',
        date: '2026-12-10',
        totalAmountPaisa: 250000, // ৳2,500 (50% collected!)
        walletId: 'w-cash',
        subCategoryId: 's-tui',
        tuitionStudentId: 'st-1',
      }),
      makeTx({
        id: 't-adj-neg',
        kind: 'balance_adjustment',
        date: '2026-12-11',
        totalAmountPaisa: -12000, // -৳120
        walletId: 'w-cash',
        subCategoryId: null,
      }),
    ],
    monthlyGoals: [
      makeMonthlyGoal({
        id: 'mg-12',
        monthKey: '2026-12',
        baseSpendingLimitPaisa: 100000, // ৳1,000
        savingsTargetPaisa: 400000, // ৳4,000
      }),
    ],
  });

  mockSnapshotState.data = snapshot;

  it('masks GoalAlertCard percentages, bar widths, aria-valuenow, and early-warning % text', () => {
    const html = renderWithProviders(<GoalAlertCard />);
    expect(html).toContain('****');
    expect(html).toContain('role="progressbar"');
    expect(html).not.toContain('aria-valuenow="85"');
    expect(html).not.toContain('85%');
    expect(html).not.toContain('width:85%');
    expect(html).not.toContain('৳');
    expect(html).not.toContain('850');
    expect(html).not.toContain('1,000');
  });

  it('masks TuitionBoardView collected %, aria-valuenow, bar width, and pending tone', () => {
    const html = renderWithProviders(<TuitionBoardView />);
    expect(html).toContain('**** collected');
    expect(html).not.toContain('50% collected');
    expect(html).not.toContain('aria-valuenow="50"');
    expect(html).not.toContain('width:50%');
    // Pending total KPI stays neutral text color (not amber tone) while masked;
    // the PARTIAL status badge legitimately uses amber text for the workflow status.
    expect(html).toContain(
      'Pending</p><div class="tabular-nums mt-1 text-xl font-semibold tracking-tight text-[var(--text-primary)]"',
    );
    expect(html).not.toContain('2,500');
    expect(html).not.toContain('5,000');
  });

  it('masks WalletsView negative balance/savings/runway/over-allocated leaks and TransactionRow balance_adjustment tone', () => {
    const walletsHtml = renderWithProviders(<WalletsView onOpenCategories={() => {}} />);
    expect(walletsHtml).toContain('****');
    expect(walletsHtml).not.toContain('৳');
    expect(walletsHtml).not.toContain('-250');
    expect(walletsHtml).not.toContain('Over-allocated');
    // Check specific sections that must NOT use rose/emerald sign tones while masked
    // (`Payables (I Owe)` summary row legitimately uses semantic rose for liabilities).
    const onBudgetSection = walletsHtml.match(/On-Budget Total<\/h2>.*?<\/div>/)?.[0] ?? '';
    expect(onBudgetSection.length).toBeGreaterThan(0);
    expect(onBudgetSection).not.toContain('status-rose-fg');
    const netWorthSection = walletsHtml.match(/Total Net Worth<\/h2>.*?<\/p>/)?.[0] ?? '';
    expect(netWorthSection.length).toBeGreaterThan(0);
    expect(netWorthSection).not.toContain('status-rose-fg');
    const savingsSection =
      walletsHtml.match(
        /aria-label="Savings center and sinking funds summary".*?<\/section>/,
      )?.[0] ?? '';
    expect(savingsSection.length).toBeGreaterThan(0);
    expect(savingsSection).not.toContain('status-rose-fg');
    expect(savingsSection).not.toContain('status-emerald-fg');
    expect(savingsSection).not.toContain('months');
    const pendingTuitionRow = walletsHtml.match(/Pending Tuition.*?<\/dd>/)?.[0] ?? '';
    expect(pendingTuitionRow.length).toBeGreaterThan(0);
    expect(pendingTuitionRow).not.toContain('status-amber-fg');
    const cashRow = walletsHtml.match(/মানিব্যাগ.*?<\/li>/)?.[0] ?? '';
    expect(cashRow.length).toBeGreaterThan(0);
    expect(cashRow).toContain('text-[var(--text-primary)]" aria-label="Amount hidden">****</span>');
    expect(cashRow).not.toMatch(/(?<!hover:)text-\[var\(--status-rose-fg\)\]/);

    const index = buildHistorySearchIndex(snapshot);
    const adjRow = index.items.find((r) => r.transaction.id === 't-adj-neg');
    expect(adjRow).toBeDefined();
    if (adjRow !== undefined) {
      const rowHtml = renderWithProviders(
        <ul>
          <TransactionRow
            item={adjRow}
            timeZone="Asia/Dhaka"
            onEdit={() => {}}
            onDelete={() => {}}
          />
        </ul>,
      );
      expect(rowHtml).toContain(
        'text-[var(--text-primary)]"><span class="tabular-nums" aria-label="Amount hidden">****</span>',
      );
      expect(rowHtml).not.toMatch(/(?<!hover:)text-\[var\(--status-rose-fg\)\]/);
      expect(rowHtml).not.toContain('status-emerald-fg');
      expect(rowHtml).not.toContain('120');
      expect(rowHtml).not.toContain('৳');
    }
  });

  it('masks CategoriesView reallocations/overspent, EmergencyRunwayCard, and SinkingFunds over-allocation leaks', () => {
    const categoriesHtml = renderWithProviders(<CategoriesView />);
    const reallocTable = categoriesHtml.match(/<table.*?<\/table>/)?.[0] ?? '';
    expect(reallocTable.length).toBeGreaterThan(0);
    expect(reallocTable).not.toContain('status-emerald-fg');
    expect(reallocTable).not.toContain('status-rose-fg');
    expect(reallocTable).not.toContain('+<span');
    expect(reallocTable).not.toContain('-<span');

    const runwayHtml = renderWithProviders(
      <EmergencyRunwayCard
        runway={{
          monthKey: '2026-12',
          liquidSavingsBalancePaisa: 300000,
          totalWealthSavingsPaisa: 900000,
          avgMonthlyEssentialExpensePaisa: 100000,
          runwayMonths: 3,
          totalWealthRunwayMonths: 9,
          sampleMonths: ['2026-10', '2026-11'],
        }}
      />,
    );
    expect(runwayHtml).toContain('****');
    expect(runwayHtml).not.toContain('3.0 months');
    expect(runwayHtml).not.toContain('9.0 months');
    expect(runwayHtml).not.toContain('Including Investments');

    const fundsHtml = renderWithProviders(
      <SinkingFundsSection
        sinkingFunds={{
          monthKey: '2026-12',
          liquidSavingsBalancePaisa: 0,
          totalAllocatedPaisa: 200000,
          unallocatedSavingsPaisa: -200000,
          isOverAllocated: true,
          overAllocatedAmountPaisa: 200000,
          goals: [
            {
              goalId: 'sg-1',
              name: 'Laptop Fund',
              targetAmountPaisa: 500000,
              allocatedAmountPaisa: 200000,
              remainingNeededPaisa: 300000,
              progressPercent: 40,
              targetDate: null,
              remainingMonths: null,
              monthlyRequiredPaisa: null,
              icon: 'piggy-bank',
              color: '#10b981',
              sortOrder: 0,
            },
          ],
        }}
        allGoals={[overAllocatedGoal]}
      />,
    );
    expect(fundsHtml).not.toContain('Over-allocated by');
    expect(fundsHtml).not.toContain('40% funded');

    const previewHtml = renderWithProviders(
      <SinkingFundAllocationPreview
        liquidSavingsBalancePaisa={0}
        currentTotalAllocatedPaisa={0}
        originalGoal={null}
        draftAllocatedPaisa={200000}
      />,
    );
    expect(previewHtml).not.toContain('Over-allocated by');
    expect(previewHtml).not.toContain('status-amber-fg');
  });

  it('renders DriveBackupPanel without leaking secrets, env var names, or tokens', () => {
    const html = renderWithProviders(<DriveBackupPanel />);
    expect(html).toContain('Google Drive Snapshots');
    expect(html).toContain('drive.file');
    expect(html).not.toContain('refresh_token');
    expect(html).not.toContain('GOOGLE_CLIENT_SECRET');
    expect(html).not.toContain('DRIVE_TOKEN_ENCRYPTION_KEY');
    expect(html).not.toContain('VITE_GOOGLE_CLIENT_ID');
  });
});

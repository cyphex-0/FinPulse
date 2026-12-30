import { useMemo, useRef, useState } from 'react';
import { computeTuitionBoard } from '../../../shared/accounting/analytics-and-tuition';
import {
  computeMonthlyCashflowAndSavings,
  computeNetWorth,
} from '../../../shared/accounting/ledger-and-balances';
import {
  computeEmergencyRunway,
  computeSinkingFunds,
} from '../../../shared/accounting/savings-health';
import { sumPaisa, type Paisa } from '../../../shared/money';
import type { Wallet } from '../../../shared/schema';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EntityBadge } from '../../components/EntityIcons';
import {
  ArchiveIcon,
  ArrowDownIcon,
  ArrowLeftRightIcon,
  ArrowUpIcon,
  BanknoteIcon,
  ChevronDownIcon,
  FolderIcon,
  GripVerticalIcon,
  PencilIcon,
  PlusIcon,
  ScaleIcon,
  TrashIcon,
} from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { useAccountingSnapshot } from '../../hooks/useFinPulseData';
import { useMonth } from '../../month/month-context';
import { usePrivacyMask } from '../../privacy/privacy-context';
import { PRIVACY_MASK_TEXT } from '../../privacy/privacy-store';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { useSyncBootstrap } from '../../sync/sync-context';
import { DebtLedgerView } from '../debts/DebtLedgerView';
import { partitionContactsByStatus } from '../debts/debt-service';
import { useIncomeDrawer } from '../income/income-context';
import { useOnboarding } from '../onboarding/onboarding-context';
import { useTransferDrawer } from '../transfers/transfer-context';
import {
  getLinkedFeeTransactions,
  restoreTransferWithFeeCascade,
  softDeleteTransferWithFeeCascade,
} from '../transfers/transfer-service';
import { useUndoToast } from '../transactions/undo-toast-context';
import { SavingsCenterView } from '../savings/SavingsCenterView';
import { formatRunwayMonths } from '../savings/savings-service';
import { TuitionBoardView } from '../tuition/TuitionBoardView';
import { ReconcileWalletDrawer } from './ReconcileWalletDrawer';
import { CreateWalletDrawer, EditWalletDrawer } from './WalletDrawer';
import {
  archiveOrDeleteWallet,
  getWalletReferenceCount,
  reorderWallets,
  unarchiveWallet,
} from './wallet-service';

export type WalletsSubTab =
  'overview' | 'savings' | 'tuition' | 'receivables' | 'payables' | 'settled';

const WALLET_TABS: readonly { id: WalletsSubTab; label: string }[] = [
  { id: 'overview', label: 'Wallets' },
  { id: 'savings', label: 'Savings' },
  { id: 'tuition', label: 'Tuition' },
  { id: 'receivables', label: 'Receivables' },
  { id: 'payables', label: 'Payables' },
  { id: 'settled', label: 'Settled' },
];

function WalletRowCard({
  wallet,
  balancePaisa,
  isMasked,
  canMoveUp,
  canMoveDown,
  isDragging,
  onMove,
  onEdit,
  onReconcile,
  onTransfer,
  onArchiveOrDelete,
  onUnarchive,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: {
  wallet: Wallet;
  balancePaisa: Paisa;
  isMasked: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  isDragging: boolean;
  onMove: (delta: -1 | 1) => void;
  onEdit: () => void;
  onReconcile: () => void;
  onTransfer: () => void;
  onArchiveOrDelete: () => void;
  onUnarchive: () => void;
  onDragStart: () => void;
  onDragOver: (event: React.DragEvent<HTMLLIElement>) => void;
  onDrop: () => void;
  onDragEnd: () => void;
}) {
  return (
    <li
      draggable={!wallet.isArchived}
      inert={isDragging || undefined}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3 transition-opacity ${
        isDragging ? 'opacity-40 select-none' : ''
      } ${wallet.isArchived ? 'opacity-75' : ''}`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {!wallet.isArchived ? (
          <span
            aria-hidden="true"
            className="hidden cursor-grab text-[var(--text-muted)] active:cursor-grabbing sm:inline-flex"
            title="Drag to reorder"
          >
            <GripVerticalIcon className="h-4 w-4" />
          </span>
        ) : null}
        <EntityBadge icon={wallet.icon} color={wallet.color} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {wallet.name}
            </span>
            {wallet.isDefault ? (
              <span className="rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-soft-fg)]">
                Default
              </span>
            ) : null}
            {wallet.isArchived ? (
              <span className="rounded-md bg-[var(--surface-panel)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                Archived
              </span>
            ) : null}
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            {wallet.isOnBudget
              ? 'On-Budget · Spending'
              : wallet.containerType === 'investment'
                ? 'Off-Budget · Investment'
                : 'Off-Budget · Liquid Savings'}
          </p>
        </div>
      </div>

      <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-end">
        <MoneyAmount
          paisa={balancePaisa}
          className={`text-sm font-semibold ${
            !isMasked && balancePaisa < 0
              ? 'text-[var(--status-rose-fg)]'
              : 'text-[var(--text-primary)]'
          }`}
        />

        <div className="flex items-center gap-1">
          {!wallet.isArchived ? (
            <>
              <button
                type="button"
                disabled={!canMoveUp}
                onClick={() => {
                  onMove(-1);
                }}
                aria-label={`Move ${wallet.name} up`}
                title="Move up"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
              >
                <ArrowUpIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!canMoveDown}
                onClick={() => {
                  onMove(1);
                }}
                aria-label={`Move ${wallet.name} down`}
                title="Move down"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
              >
                <ArrowDownIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onReconcile}
                aria-label={`Reconcile ${wallet.name} balance`}
                title="Reconcile balance"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              >
                <ScaleIcon className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onTransfer}
                aria-label={`Transfer from ${wallet.name}`}
                title="Transfer from wallet"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              >
                <ArrowLeftRightIcon className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onEdit}
                aria-label={`Edit ${wallet.name}`}
                title="Edit wallet"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              >
                <PencilIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onArchiveOrDelete}
                aria-label={`Archive or delete ${wallet.name}`}
                title="Archive / Delete"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--status-rose-bg)] hover:text-[var(--status-rose-fg)]"
              >
                <ArchiveIcon className="h-3.5 w-3.5" />
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onUnarchive}
              className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
            >
              Restore
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

export function WalletsView({
  activeTab = 'overview',
  focusStudentId = null,
  focusContactId = null,
  focusDebtEntryId = null,
  onSelectTab,
  onClearFocus,
  onOpenCategories,
  onOpenSettings,
  onOpenGoals,
  onSearchHistory,
}: {
  activeTab?: WalletsSubTab;
  focusStudentId?: string | null;
  focusContactId?: string | null;
  focusDebtEntryId?: string | null;
  onSelectTab?: (tab: WalletsSubTab) => void;
  onClearFocus?: () => void;
  onOpenCategories: () => void;
  onOpenSettings?: () => void;
  onOpenGoals?: () => void;
  onSearchHistory?: (query: string) => void;
}) {
  const {
    state: { monthKey, monthLabel },
  } = useMonth();
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { data: snapshot, isLoaded } = useAccountingSnapshot();
  const bootstrap = useSyncBootstrap();
  const { openNewTransfer, openEditTransfer } = useTransferDrawer();
  const {
    actions: { openNewIncome },
  } = useIncomeDrawer();
  const { openOnboarding } = useOnboarding();
  const { showUndoToast } = useUndoToast();

  const [internalTab, setInternalTab] = useState<WalletsSubTab>('overview');
  const currentTab = onSelectTab !== undefined ? activeTab : internalTab;
  const setTab = (next: WalletsSubTab) => {
    if (onSelectTab !== undefined) {
      onSelectTab(next);
    } else {
      setInternalTab(next);
    }
  };

  const [includeDebts, setIncludeDebts] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingWalletId, setEditingWalletId] = useState<string | null>(null);
  const [reconcilingWalletId, setReconcilingWalletId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [draggedWalletId, setDraggedWalletId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [walletConfirm, setWalletConfirm] = useState<{
    wallet: Wallet;
    refCount: number;
  } | null>(null);
  const [transferConfirm, setTransferConfirm] = useState<{
    transferId: string;
    feeCount: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const netWorth = useMemo(
    () => computeNetWorth(snapshot, { kind: 'month', monthKey }),
    [snapshot, monthKey],
  );
  const tuitionBoard = useMemo(() => computeTuitionBoard(snapshot, monthKey), [snapshot, monthKey]);
  const savingsOverview = useMemo(() => {
    const cashflow = computeMonthlyCashflowAndSavings(snapshot, monthKey);
    const runway = computeEmergencyRunway(snapshot, monthKey);
    const sinkingFunds = computeSinkingFunds(snapshot, monthKey);
    return {
      netSavingsPaisa: cashflow.savings.netSavingsPaisa,
      runwayMonths: runway.runwayMonths,
      isOverAllocated: sinkingFunds.isOverAllocated,
      goalCount: sinkingFunds.goals.length,
    };
  }, [snapshot, monthKey]);
  const liveDebtSummary = useMemo(() => {
    const partitioned = partitionContactsByStatus(snapshot.contacts, snapshot.debtEntries);
    return {
      receivableCount: partitioned.receivables.length,
      receivableTotalPaisa: sumPaisa(partitioned.receivables.map((c) => c.outstandingPaisa)),
      payableCount: partitioned.payables.length,
      payableTotalPaisa: sumPaisa(partitioned.payables.map((c) => c.outstandingPaisa)),
      settledCount: partitioned.settled.length,
    };
  }, [snapshot.contacts, snapshot.debtEntries]);

  const balanceById = useMemo(
    () => new Map(netWorth.walletBalances.map((wb) => [wb.walletId, wb.balancePaisa])),
    [netWorth.walletBalances],
  );

  const liveWallets = useMemo(
    () =>
      snapshot.wallets
        .filter((w) => w.deletedAt === null)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [snapshot.wallets],
  );
  const activeWallets = useMemo(() => liveWallets.filter((w) => !w.isArchived), [liveWallets]);
  const archivedWallets = useMemo(() => liveWallets.filter((w) => w.isArchived), [liveWallets]);

  const onBudgetWallets = activeWallets.filter((w) => w.isOnBudget);
  const liquidSavingsWallets = activeWallets.filter(
    (w) => !w.isOnBudget && w.containerType === 'savings',
  );
  const investmentWallets = activeWallets.filter(
    (w) => !w.isOnBudget && w.containerType === 'investment',
  );
  const otherOffBudgetWallets = activeWallets.filter(
    (w) => !w.isOnBudget && w.containerType === 'spending',
  );

  const walletById = useMemo(() => new Map(liveWallets.map((w) => [w.id, w])), [liveWallets]);

  const recentTransfers = useMemo(
    () =>
      snapshot.transactions
        .filter((t) => t.deletedAt === null && t.kind === 'transfer')
        .sort((a, b) => b.date.localeCompare(a.date) || b.occurredAt.localeCompare(a.occurredAt))
        .slice(0, 12),
    [snapshot.transactions],
  );

  const editingWallet = editingWalletId !== null ? walletById.get(editingWalletId) : undefined;
  const reconcilingWallet =
    reconcilingWalletId !== null ? walletById.get(reconcilingWalletId) : undefined;

  const reorderWithinGroup = (group: readonly Wallet[], walletId: string, targetIndex: number) => {
    const currentIdx = group.findIndex((w) => w.id === walletId);
    if (
      currentIdx < 0 ||
      targetIndex < 0 ||
      targetIndex >= group.length ||
      currentIdx === targetIndex
    ) {
      return;
    }
    const nextGroupIds = group.map((w) => w.id);
    const [moved] = nextGroupIds.splice(currentIdx, 1);
    if (moved === undefined) {
      return;
    }
    nextGroupIds.splice(targetIndex, 0, moved);

    // Preserve global sort order relative to wallets outside this group.
    const groupIdSet = new Set(group.map((w) => w.id));
    let ptr = 0;
    const globalOrder = liveWallets.map((w) => {
      if (groupIdSet.has(w.id)) {
        const replacement = nextGroupIds[ptr] ?? w.id;
        ptr += 1;
        return replacement;
      }
      return w.id;
    });

    setActionError(null);
    void reorderWallets(getDefaultSyncOutbox(), getAppDb(), globalOrder).catch((err: unknown) => {
      setActionError(err instanceof Error ? err.message : 'Unable to reorder wallets.');
    });
  };

  const handleRequestArchiveOrDelete = (wallet: Wallet) => {
    setActionError(null);
    void getWalletReferenceCount(getAppDb(), wallet.id)
      .then((refCount) => {
        setWalletConfirm({ wallet, refCount });
      })
      .catch((err: unknown) => {
        setActionError(err instanceof Error ? err.message : 'Unable to inspect wallet references.');
      });
  };

  const renderGroup = (title: string, items: readonly Wallet[], emptyText: string) => (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h2>
        <span className="text-xs text-[var(--text-muted)] tabular-nums">{items.length}</span>
      </div>
      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 py-3 text-xs text-[var(--text-muted)]">
          {emptyText}
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((wallet, idx) => (
            <WalletRowCard
              key={wallet.id}
              wallet={wallet}
              balancePaisa={balanceById.get(wallet.id) ?? 0}
              isMasked={isMasked}
              canMoveUp={idx > 0}
              canMoveDown={idx < items.length - 1}
              isDragging={draggedWalletId === wallet.id}
              onMove={(delta) => {
                reorderWithinGroup(items, wallet.id, idx + delta);
              }}
              onEdit={() => {
                setEditingWalletId(wallet.id);
              }}
              onReconcile={() => {
                setReconcilingWalletId(wallet.id);
              }}
              onTransfer={() => {
                openNewTransfer({ sourceWalletId: wallet.id });
              }}
              onArchiveOrDelete={() => {
                handleRequestArchiveOrDelete(wallet);
              }}
              onUnarchive={() => {
                setActionError(null);
                void unarchiveWallet(getDefaultSyncOutbox(), getAppDb(), wallet.id).catch(
                  (err: unknown) => {
                    setActionError(
                      err instanceof Error ? err.message : 'Unable to restore wallet.',
                    );
                  },
                );
              }}
              onDragStart={() => {
                setDraggedWalletId(wallet.id);
              }}
              onDragOver={(event) => {
                event.preventDefault();
              }}
              onDrop={() => {
                if (draggedWalletId !== null && draggedWalletId !== wallet.id) {
                  reorderWithinGroup(items, draggedWalletId, idx);
                }
                setDraggedWalletId(null);
              }}
              onDragEnd={() => {
                setDraggedWalletId(null);
              }}
            />
          ))}
        </ul>
      )}
    </div>
  );

  const waitingForBootstrap =
    isLoaded && liveWallets.length === 0 && (!bootstrap.completed || bootstrap.isBootstrapping);

  const tabButtonRefs = useRef<Partial<Record<WalletsSubTab, HTMLButtonElement | null>>>({});

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = WALLET_TABS.findIndex((t) => t.id === currentTab);
    if (idx < 0) return;
    let nextIdx: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIdx = (idx + 1) % WALLET_TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIdx = (idx - 1 + WALLET_TABS.length) % WALLET_TABS.length;
    } else if (event.key === 'Home') {
      nextIdx = 0;
    } else if (event.key === 'End') {
      nextIdx = WALLET_TABS.length - 1;
    }
    if (nextIdx === null) return;
    const targetTab = WALLET_TABS[nextIdx];
    if (targetTab === undefined) return;
    event.preventDefault();
    setTab(targetTab.id);
    tabButtonRefs.current[targetTab.id]?.focus();
  };

  const displayedNetWorth = includeDebts
    ? netWorth.netWorthWithDebtPaisa
    : netWorth.baseNetWorthPaisa;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Wallets
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            On-Budget cash, Off-Budget savings &amp; investments, transfers, and reconciliation as
            of {monthLabel}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenCategories}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
          >
            <FolderIcon className="h-4 w-4" />
            <span>Categories</span>
          </button>
          <button
            type="button"
            onClick={() => {
              openNewIncome();
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
          >
            <BanknoteIcon className="h-4 w-4" />
            <span>Add Income</span>
          </button>
          <button
            type="button"
            disabled={activeWallets.length < 2}
            onClick={() => {
              openNewTransfer();
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
          >
            <ArrowLeftRightIcon className="h-4 w-4" />
            <span>Transfer</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateOpen(true);
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <PlusIcon className="h-4 w-4" />
            <span>New Wallet</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation keeping mobile bottom bar strictly at 5 tabs */}
      <div
        role="tablist"
        aria-label="Wallets sections"
        onKeyDown={handleTabKeyDown}
        className="flex gap-1 overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-1"
      >
        {WALLET_TABS.map((tab) => {
          const selected = currentTab === tab.id;
          const badgeCount =
            tab.id === 'tuition'
              ? tuitionBoard.partialCount + tuitionBoard.unpaidCount
              : tab.id === 'receivables'
                ? liveDebtSummary.receivableCount
                : tab.id === 'payables'
                  ? liveDebtSummary.payableCount
                  : tab.id === 'settled'
                    ? liveDebtSummary.settledCount
                    : 0;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabButtonRefs.current[tab.id] = el;
              }}
              type="button"
              role="tab"
              tabIndex={selected ? 0 : -1}
              aria-selected={selected}
              onClick={() => {
                setTab(tab.id);
              }}
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                selected
                  ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span>{tab.label}</span>
              {badgeCount > 0 ? (
                <span className="rounded-full bg-[var(--surface-panel)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)] tabular-nums">
                  {badgeCount}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {currentTab === 'savings' ? (
        <SavingsCenterView {...(onOpenGoals !== undefined ? { onOpenGoals } : {})} />
      ) : currentTab === 'tuition' ? (
        <TuitionBoardView
          focusStudentId={focusStudentId}
          {...(onSearchHistory !== undefined ? { onSearchHistoryForStudent: onSearchHistory } : {})}
        />
      ) : currentTab === 'receivables' || currentTab === 'payables' || currentTab === 'settled' ? (
        <DebtLedgerView
          mode={currentTab}
          focusContactId={focusContactId}
          focusDebtEntryId={focusDebtEntryId}
          {...(onClearFocus !== undefined ? { onClearFocus } : {})}
          {...(onOpenSettings !== undefined ? { onOpenSettings } : {})}
          {...(onSearchHistory !== undefined ? { onSearchHistoryForContact: onSearchHistory } : {})}
        />
      ) : (
        <>
          {actionError !== null ? (
            <div
              role="alert"
              className="rounded-xl border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-4 py-3 text-xs text-[var(--status-rose-fg)]"
            >
              {actionError}
            </div>
          ) : null}

          {waitingForBootstrap ? (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-[var(--status-slate-border)] bg-[var(--status-slate-bg)] px-4 py-3 text-sm text-[var(--status-slate-fg)]"
            >
              Checking cloud sync for existing wallets before offering first-time setup…
            </div>
          ) : null}

          {/* 3 Core Summary Cards */}
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
              <h2 className="text-xs font-medium text-[var(--text-muted)]">On-Budget Total</h2>
              <MoneyAmount
                paisa={netWorth.onBudgetTotalPaisa}
                as="div"
                className={`mt-2 text-2xl font-semibold tracking-tight ${
                  !isMasked && netWorth.onBudgetTotalPaisa < 0
                    ? 'text-[var(--status-rose-fg)]'
                    : 'text-[var(--text-primary)]'
                }`}
              />
              <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                Spendable cash shown on Home Dashboard.
              </p>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
              <h2 className="text-xs font-medium text-[var(--text-muted)]">Off-Budget Total</h2>
              <MoneyAmount
                paisa={netWorth.offBudgetTotalPaisa}
                as="div"
                className="mt-2 text-2xl font-semibold tracking-tight text-[var(--text-primary)]"
              />
              <dl className="mt-2.5 space-y-1 border-t border-[var(--border-subtle)] pt-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Liquid Savings</dt>
                  <dd>
                    <MoneyAmount
                      paisa={netWorth.liquidSavingsBalancePaisa}
                      className="font-medium text-[var(--status-emerald-fg)]"
                    />
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-muted)]">Investments</dt>
                  <dd>
                    <MoneyAmount
                      paisa={netWorth.investmentsBalancePaisa}
                      className="font-medium text-[var(--text-secondary)]"
                    />
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-medium text-[var(--text-muted)]">Total Net Worth</h2>
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    name="includeDebts"
                    checked={includeDebts}
                    onChange={(event) => {
                      setIncludeDebts(event.target.checked);
                    }}
                    className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
                  />
                  <span>Include Debts</span>
                </label>
              </div>
              <MoneyAmount
                paisa={displayedNetWorth}
                as="div"
                className={`mt-2 text-2xl font-semibold tracking-tight ${
                  !isMasked && displayedNetWorth < 0
                    ? 'text-[var(--status-rose-fg)]'
                    : 'text-[var(--text-primary)]'
                }`}
              />
              {includeDebts ? (
                <dl className="mt-2.5 space-y-1 border-t border-[var(--border-subtle)] pt-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">+ Receivables</dt>
                    <dd>
                      <MoneyAmount
                        paisa={netWorth.totalReceivablesOutstandingPaisa}
                        className="font-medium text-[var(--status-emerald-fg)]"
                      />
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--text-muted)]">- Payables</dt>
                    <dd>
                      <MoneyAmount
                        paisa={netWorth.totalPayablesOutstandingPaisa}
                        className="font-medium text-[var(--status-rose-fg)]"
                      />
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                  On-Budget + Liquid Savings + Investments.
                </p>
              )}
            </div>
          </div>

          {/* Empty State when loaded & 0 wallets */}
          {isLoaded && liveWallets.length === 0 ? (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-6 text-center">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">No Wallets Yet</h2>
              <p className="mx-auto mt-1.5 max-w-[52ch] text-sm text-[var(--text-secondary)]">
                Separate your spendable cash (মানিব্যাগ, bKash) from Off-Budget savings &amp;
                investments to keep monthly limits accurate.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {bootstrap.completed ? (
                  <button
                    type="button"
                    onClick={openOnboarding}
                    className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                  >
                    Start Setup Wizard
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setCreateOpen(true);
                  }}
                  className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                >
                  Create First Wallet
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {renderGroup(
                'On-Budget (Spendable)',
                onBudgetWallets,
                'No On-Budget wallets yet. Add cash or mobile wallets to track daily spending.',
              )}
              {renderGroup(
                'Off-Budget · Liquid Savings',
                liquidSavingsWallets,
                'No Liquid Savings wallets yet. Add one to track monthly savings & emergency runway.',
              )}
              {renderGroup(
                'Off-Budget · Investments',
                investmentWallets,
                'No Investment wallets yet. Add mutual funds, DPS, or FDR accounts separately from cash.',
              )}
              {otherOffBudgetWallets.length > 0
                ? renderGroup('Off-Budget · Other', otherOffBudgetWallets, '')
                : null}

              {archivedWallets.length > 0 ? (
                <div className="space-y-2.5">
                  <button
                    type="button"
                    aria-expanded={showArchived}
                    onClick={() => {
                      setShowArchived((prev) => !prev);
                    }}
                    className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <ChevronDownIcon
                      className={`h-4 w-4 transition-transform ${showArchived ? 'rotate-180' : ''}`}
                    />
                    <span>Archived Wallets ({archivedWallets.length})</span>
                  </button>
                  {showArchived ? (
                    <ul className="space-y-2">
                      {archivedWallets.map((wallet) => (
                        <WalletRowCard
                          key={wallet.id}
                          wallet={wallet}
                          balancePaisa={balanceById.get(wallet.id) ?? 0}
                          isMasked={isMasked}
                          canMoveUp={false}
                          canMoveDown={false}
                          isDragging={false}
                          onMove={() => {}}
                          onEdit={() => {}}
                          onReconcile={() => {}}
                          onTransfer={() => {}}
                          onArchiveOrDelete={() => {}}
                          onUnarchive={() => {
                            void unarchiveWallet(
                              getDefaultSyncOutbox(),
                              getAppDb(),
                              wallet.id,
                            ).catch((err: unknown) => {
                              setActionError(
                                err instanceof Error ? err.message : 'Unable to restore wallet.',
                              );
                            });
                          }}
                          onDragStart={() => {}}
                          onDragOver={() => {}}
                          onDrop={() => {}}
                          onDragEnd={() => {}}
                        />
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}

          {/* Recent Transfers (enables full Phase 5 transfer + fee cascade inspection/edit/delete) */}
          <div className="space-y-3 border-t border-[var(--border-subtle)] pt-6">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Recent Transfers
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Press{' '}
                  <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-panel)] px-1 py-0.5 font-sans text-[11px] font-medium text-[var(--text-primary)]">
                    T
                  </kbd>{' '}
                  anytime to move money between wallets.
                </p>
              </div>
            </div>

            {recentTransfers.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 py-4 text-xs text-[var(--text-muted)]">
                No transfers recorded yet.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
                {recentTransfers.map((tx) => {
                  const sourceName = walletById.get(tx.walletId)?.name ?? 'Unknown';
                  const targetName =
                    tx.targetWalletId !== null
                      ? (walletById.get(tx.targetWalletId)?.name ?? 'Unknown')
                      : 'Unknown';
                  const linkedFees = getLinkedFeeTransactions(snapshot.transactions, tx.id);
                  const feeSum = linkedFees.reduce((sum, f) => sum + f.totalAmountPaisa, 0);

                  return (
                    <li
                      key={tx.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                          {sourceName} → {targetName}
                        </p>
                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                          <span className="tabular-nums">{tx.date}</span>
                          {tx.note !== null ? ` · ${tx.note}` : ''}
                          {linkedFees.length > 0 ? (
                            <span className="ml-2 inline-flex items-center gap-1 rounded bg-[var(--status-amber-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--status-amber-fg)]">
                              Fee <MoneyAmount paisa={feeSum} />
                            </span>
                          ) : null}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <MoneyAmount
                          paisa={tx.totalAmountPaisa}
                          className="text-sm font-semibold text-[var(--text-primary)]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            openEditTransfer(tx.id);
                          }}
                          aria-label={`Edit transfer from ${sourceName} to ${targetName}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                        >
                          <PencilIcon className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTransferConfirm({ transferId: tx.id, feeCount: linkedFees.length });
                          }}
                          aria-label={`Delete transfer from ${sourceName} to ${targetName}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--status-rose-bg)] hover:text-[var(--status-rose-fg)]"
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Live Tuition & Debts Summary + Phase 9 Savings Center Reservation */}
          <div className="grid gap-4 border-t border-[var(--border-subtle)] pt-6 lg:grid-cols-2">
            <section
              aria-label="Tuition and debts summary"
              className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Tuition &amp; Debts
                </h2>
                <span className="text-[11px] text-[var(--text-muted)]">Live summary</span>
              </div>
              <dl className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">Pending Tuition ({monthLabel})</dt>
                  <dd className="flex items-center gap-2">
                    <MoneyAmount
                      paisa={tuitionBoard.pendingTotalPaisa}
                      className={`font-semibold ${
                        !isMasked && tuitionBoard.pendingTotalPaisa > 0
                          ? 'text-[var(--status-amber-fg)]'
                          : 'text-[var(--text-primary)]'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setTab('tuition');
                      }}
                      className="font-semibold text-[var(--accent)] hover:underline"
                    >
                      Open
                    </button>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">Receivables (Owed to Me)</dt>
                  <dd className="flex items-center gap-2">
                    <MoneyAmount
                      paisa={liveDebtSummary.receivableTotalPaisa}
                      className="font-semibold text-[var(--status-emerald-fg)]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setTab('receivables');
                      }}
                      className="font-semibold text-[var(--accent)] hover:underline"
                    >
                      Open
                    </button>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">Payables (I Owe)</dt>
                  <dd className="flex items-center gap-2">
                    <MoneyAmount
                      paisa={liveDebtSummary.payableTotalPaisa}
                      className="font-semibold text-[var(--status-rose-fg)]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setTab('payables');
                      }}
                      className="font-semibold text-[var(--accent)] hover:underline"
                    >
                      Open
                    </button>
                  </dd>
                </div>
              </dl>
            </section>

            <section
              aria-label="Savings center and sinking funds summary"
              className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Savings Center &amp; Sinking Funds
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setTab('savings');
                  }}
                  className="text-xs font-semibold text-[var(--accent)] hover:underline"
                >
                  Open Savings Center
                </button>
              </div>
              <dl className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">Net Savings ({monthLabel})</dt>
                  <dd>
                    <MoneyAmount
                      paisa={savingsOverview.netSavingsPaisa}
                      className={`font-semibold ${
                        isMasked
                          ? 'text-[var(--text-primary)]'
                          : savingsOverview.netSavingsPaisa < 0
                            ? 'text-[var(--status-rose-fg)]'
                            : savingsOverview.netSavingsPaisa > 0
                              ? 'text-[var(--status-emerald-fg)]'
                              : 'text-[var(--text-primary)]'
                      }`}
                    />
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">Emergency Fund Runway</dt>
                  <dd className="font-semibold text-[var(--text-primary)] tabular-nums">
                    {isMasked
                      ? PRIVACY_MASK_TEXT
                      : formatRunwayMonths(savingsOverview.runwayMonths)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">Total Wealth</dt>
                  <dd>
                    <MoneyAmount
                      paisa={netWorth.totalWealthSavingsPaisa}
                      className="font-semibold text-[var(--text-primary)]"
                    />
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">Sinking Funds</dt>
                  <dd className="font-medium text-[var(--text-secondary)] tabular-nums">
                    {String(savingsOverview.goalCount)} active
                    {!isMasked && savingsOverview.isOverAllocated ? (
                      <span className="ml-1.5 rounded bg-[var(--status-amber-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-amber-fg)]">
                        Over-allocated
                      </span>
                    ) : null}
                  </dd>
                </div>
              </dl>
            </section>
          </div>
        </>
      )}

      {createOpen ? (
        <CreateWalletDrawer
          open
          defaultEffectiveDate={`${monthKey}-01`}
          onClose={() => {
            setCreateOpen(false);
          }}
        />
      ) : null}

      {editingWallet !== undefined ? (
        <EditWalletDrawer
          wallet={editingWallet}
          onClose={() => {
            setEditingWalletId(null);
          }}
        />
      ) : null}

      {reconcilingWallet !== undefined ? (
        <ReconcileWalletDrawer
          wallet={reconcilingWallet}
          wallets={snapshot.wallets}
          transactions={snapshot.transactions}
          onClose={() => {
            setReconcilingWalletId(null);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={walletConfirm !== null}
        title={
          walletConfirm !== null && walletConfirm.refCount > 0
            ? `Archive ${walletConfirm.wallet.name}?`
            : `Delete ${walletConfirm?.wallet.name ?? 'wallet'}?`
        }
        description={
          walletConfirm !== null && walletConfirm.refCount > 0
            ? `This wallet is referenced by ${String(walletConfirm.refCount)} record${walletConfirm.refCount === 1 ? '' : 's'}. Archiving hides it from new entries while keeping historical balances intact. You can restore it anytime.`
            : 'No records reference this wallet. Deleting moves it to Trash (recoverable for 30 days).'
        }
        confirmLabel={
          walletConfirm !== null && walletConfirm.refCount > 0 ? 'Archive Wallet' : 'Delete Wallet'
        }
        tone={walletConfirm !== null && walletConfirm.refCount > 0 ? 'primary' : 'danger'}
        busy={busy}
        onCancel={() => {
          setWalletConfirm(null);
        }}
        onConfirm={() => {
          if (!walletConfirm) {
            return;
          }
          setBusy(true);
          setActionError(null);
          void archiveOrDeleteWallet(getDefaultSyncOutbox(), getAppDb(), walletConfirm.wallet.id)
            .then(() => {
              setWalletConfirm(null);
            })
            .catch((err: unknown) => {
              setActionError(err instanceof Error ? err.message : 'Unable to update wallet.');
              setWalletConfirm(null);
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      />

      <ConfirmDialog
        open={transferConfirm !== null}
        title="Delete Transfer?"
        description={
          transferConfirm !== null && transferConfirm.feeCount > 0
            ? `This will move the transfer and its ${String(transferConfirm.feeCount)} linked transfer fee expense${transferConfirm.feeCount === 1 ? '' : 's'} to Trash (recoverable for 30 days).`
            : 'This will move the transfer to Trash (recoverable for 30 days).'
        }
        confirmLabel={
          transferConfirm !== null && transferConfirm.feeCount > 0
            ? 'Delete Transfer & Fee'
            : 'Delete Transfer'
        }
        busy={busy}
        onCancel={() => {
          setTransferConfirm(null);
        }}
        onConfirm={() => {
          if (!transferConfirm) {
            return;
          }
          setBusy(true);
          setActionError(null);
          void softDeleteTransferWithFeeCascade(
            getDefaultSyncOutbox(),
            getAppDb(),
            transferConfirm.transferId,
          )
            .then((deletedIds) => {
              const transferId = transferConfirm.transferId;
              const feeIds = deletedIds.filter((id) => id !== transferId);
              showUndoToast({
                message: feeIds.length > 0 ? 'Transfer & linked fee deleted' : 'Transfer deleted',
                onUndo: async () => {
                  await restoreTransferWithFeeCascade(
                    getDefaultSyncOutbox(),
                    getAppDb(),
                    transferId,
                    feeIds,
                  );
                },
              });
              setTransferConfirm(null);
            })
            .catch((err: unknown) => {
              setActionError(err instanceof Error ? err.message : 'Unable to delete transfer.');
              setTransferConfirm(null);
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      />
    </section>
  );
}

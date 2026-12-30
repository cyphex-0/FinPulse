import { memo, useMemo, useState } from 'react';
import type { SinkingFundsSummary } from '../../../shared/accounting/types';
import type { SavingsGoal } from '../../../shared/schema';
import {
  BENTO_CARD,
  BENTO_HEADING,
  BENTO_META,
  BENTO_SUBTLE_STRIP,
} from '../../components/bento-tokens';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EntityBadge } from '../../components/EntityIcons';
import {
  AlertTriangleIcon,
  ArchiveIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
} from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { usePrivacyMask } from '../../privacy/privacy-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import {
  archiveSavingsGoal,
  reorderSavingsGoals,
  softDeleteSavingsGoal,
  unarchiveSavingsGoal,
} from './savings-service';
import { CreateSinkingFundDrawer, EditSinkingFundDrawer } from './SinkingFundDrawer';

export interface SinkingFundsSectionProps {
  sinkingFunds: SinkingFundsSummary;
  allGoals: readonly SavingsGoal[];
}

export const SinkingFundsSection = memo(function SinkingFundsSection({
  sinkingFunds,
  allGoals,
}: SinkingFundsSectionProps) {
  const {
    state: { isMasked },
  } = usePrivacyMask();

  const [createOpen, setCreateOpen] = useState(false);
  const [editingGoalId, setEditingGoalId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<SavingsGoal | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const goalById = useMemo(() => new Map(allGoals.map((g) => [g.id, g])), [allGoals]);
  const archivedGoals = useMemo(
    () =>
      allGoals
        .filter((g) => g.deletedAt === null && g.isArchived)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [allGoals],
  );

  const editingGoal = editingGoalId !== null ? goalById.get(editingGoalId) : undefined;

  const handleMove = (goalId: string, delta: -1 | 1) => {
    const orderedActiveIds = sinkingFunds.goals.map((g) => g.goalId);
    const idx = orderedActiveIds.indexOf(goalId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= orderedActiveIds.length) {
      return;
    }
    const next = [...orderedActiveIds];
    const [moved] = next.splice(idx, 1);
    if (moved === undefined) return;
    next.splice(targetIdx, 0, moved);

    setActionError(null);
    void reorderSavingsGoals(getDefaultSyncOutbox(), getAppDb(), next).catch((err: unknown) => {
      setActionError(err instanceof Error ? err.message : 'Unable to reorder goals.');
    });
  };

  return (
    <section aria-labelledby="sinking-funds-title" className={`${BENTO_CARD} space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="sinking-funds-title" className={BENTO_HEADING}>
            Savings Goals (Sinking Funds)
          </h2>
          <p className={`mt-0.5 ${BENTO_META}`}>
            Virtual pots allocated strictly from Liquid Savings (excludes Investments).
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setCreateOpen(true);
          }}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
        >
          <PlusIcon className="h-4 w-4" />
          <span>New Goal</span>
        </button>
      </div>

      {/* Allocation Summary Bar */}
      <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className={BENTO_SUBTLE_STRIP}>
          <dt className={BENTO_META}>Liquid Savings</dt>
          <dd className="mt-0.5">
            <MoneyAmount
              paisa={sinkingFunds.liquidSavingsBalancePaisa}
              className="text-sm font-semibold text-[var(--text-primary)]"
            />
          </dd>
        </div>
        <div className={BENTO_SUBTLE_STRIP}>
          <dt className={BENTO_META}>Allocated to Goals</dt>
          <dd className="mt-0.5">
            <MoneyAmount
              paisa={sinkingFunds.totalAllocatedPaisa}
              className="text-sm font-semibold text-[var(--text-primary)]"
            />
          </dd>
        </div>
        <div
          className={
            !isMasked && sinkingFunds.isOverAllocated
              ? 'rounded-lg border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-3.5 py-2.5'
              : BENTO_SUBTLE_STRIP
          }
        >
          <dt
            className={
              !isMasked && sinkingFunds.isOverAllocated
                ? 'text-xs text-[var(--status-amber-fg)]'
                : BENTO_META
            }
          >
            Unallocated Savings
          </dt>
          <dd className="mt-0.5">
            <MoneyAmount
              paisa={sinkingFunds.unallocatedSavingsPaisa}
              className={`text-sm font-semibold ${
                !isMasked && sinkingFunds.isOverAllocated
                  ? 'text-[var(--status-amber-fg)]'
                  : 'text-[var(--status-emerald-fg)]'
              }`}
            />
          </dd>
        </div>
      </dl>

      {/* Non-blocking Amber Over-Allocation Warning */}
      {!isMasked && sinkingFunds.isOverAllocated ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-2 rounded-xl border border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] px-3.5 py-2.5 text-xs text-[var(--status-amber-fg)]"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
          <p className="leading-relaxed">
            Over-allocated by{' '}
            <MoneyAmount paisa={sinkingFunds.overAllocatedAmountPaisa} className="font-semibold" />{' '}
            beyond Liquid Savings. Your goals remain saved — reduce allocations or transfer more
            into Liquid Savings when ready.
          </p>
        </div>
      ) : null}

      {actionError !== null ? (
        <p role="alert" className="text-xs text-[var(--status-rose-fg)]">
          {actionError}
        </p>
      ) : null}

      {/* Active Goals List */}
      {sinkingFunds.goals.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 py-5 text-center text-xs text-[var(--text-muted)]">
          <p>
            No sinking funds yet. Create virtual pots like Emergency Fund or Laptop Fund to plan
            your Liquid Savings.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)]">
          {sinkingFunds.goals.map((item, idx) => {
            const rawGoal = goalById.get(item.goalId);
            const barWidth = Math.min(100, Math.max(0, item.progressPercent));
            const roundedPct = Math.round(item.progressPercent);

            return (
              <li key={item.goalId} className="space-y-3 px-4 py-3.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <EntityBadge icon={item.icon} color={item.color} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {item.name}
                      </p>
                      <p className="mt-0.5 text-xs text-[var(--text-muted)] tabular-nums">
                        <MoneyAmount
                          paisa={item.allocatedAmountPaisa}
                          className="font-semibold text-[var(--text-primary)]"
                        />{' '}
                        of <MoneyAmount paisa={item.targetAmountPaisa} />
                        {item.targetDate !== null ? (
                          <span>
                            {' '}
                            · Due {item.targetDate}
                            {item.remainingMonths !== null
                              ? ` (${String(item.remainingMonths)} mo left)`
                              : ''}
                          </span>
                        ) : null}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => {
                        handleMove(item.goalId, -1);
                      }}
                      aria-label={`Move ${item.name} up`}
                      title="Move up"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
                    >
                      <ArrowUpIcon className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === sinkingFunds.goals.length - 1}
                      onClick={() => {
                        handleMove(item.goalId, 1);
                      }}
                      aria-label={`Move ${item.name} down`}
                      title="Move down"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
                    >
                      <ArrowDownIcon className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingGoalId(item.goalId);
                      }}
                      aria-label={`Edit ${item.name}`}
                      title="Edit goal"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      <PencilIcon className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActionError(null);
                        void archiveSavingsGoal(
                          getDefaultSyncOutbox(),
                          getAppDb(),
                          item.goalId,
                        ).catch((err: unknown) => {
                          setActionError(
                            err instanceof Error ? err.message : 'Unable to archive goal.',
                          );
                        });
                      }}
                      aria-label={`Archive ${item.name}`}
                      title="Archive goal"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      <ArchiveIcon className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (rawGoal !== undefined) {
                          setConfirmDelete(rawGoal);
                        }
                      }}
                      aria-label={`Delete ${item.name}`}
                      title="Delete goal"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--status-rose-bg)] hover:text-[var(--status-rose-fg)]"
                    >
                      <TrashIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-panel)]">
                    <div
                      className="h-full rounded-full transition-[width] duration-200"
                      style={{
                        width: `${String(isMasked ? 0 : barWidth)}%`,
                        backgroundColor: item.color,
                      }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] tabular-nums">
                    <span>{isMasked ? '****' : `${String(roundedPct)}% funded`}</span>
                    {item.remainingNeededPaisa === 0 ? (
                      <span className="font-semibold text-[var(--status-emerald-fg)]">Funded</span>
                    ) : item.monthlyRequiredPaisa !== null ? (
                      <span>
                        Need{' '}
                        <MoneyAmount
                          paisa={item.monthlyRequiredPaisa}
                          className="font-semibold text-[var(--text-secondary)]"
                        />
                        /mo
                      </span>
                    ) : (
                      <span>
                        <MoneyAmount
                          paisa={item.remainingNeededPaisa}
                          className="font-medium text-[var(--text-secondary)]"
                        />{' '}
                        remaining
                      </span>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Collapsible Archived Goals */}
      {archivedGoals.length > 0 ? (
        <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
          <button
            type="button"
            aria-expanded={showArchived}
            onClick={() => {
              setShowArchived((prev) => !prev);
            }}
            className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ChevronDownIcon
              className={`h-4 w-4 transition-transform ${showArchived ? 'rotate-180' : ''}`}
            />
            <span>Archived Goals ({String(archivedGoals.length)})</span>
          </button>
          {showArchived ? (
            <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)]">
              {archivedGoals.map((goal) => (
                <li
                  key={goal.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <EntityBadge icon={goal.icon} color={goal.color} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-[var(--text-secondary)]">
                        {goal.name}
                      </p>
                      <p className="text-[var(--text-muted)]">
                        <MoneyAmount paisa={goal.allocatedAmountPaisa} /> /{' '}
                        <MoneyAmount paisa={goal.targetAmountPaisa} />
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingGoalId(goal.id);
                      }}
                      className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActionError(null);
                        void unarchiveSavingsGoal(
                          getDefaultSyncOutbox(),
                          getAppDb(),
                          goal.id,
                        ).catch((err: unknown) => {
                          setActionError(
                            err instanceof Error ? err.message : 'Unable to restore goal.',
                          );
                        });
                      }}
                      className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                    >
                      Restore
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {createOpen ? (
        <CreateSinkingFundDrawer
          open
          liquidSavingsBalancePaisa={sinkingFunds.liquidSavingsBalancePaisa}
          currentTotalAllocatedPaisa={sinkingFunds.totalAllocatedPaisa}
          onClose={() => {
            setCreateOpen(false);
          }}
        />
      ) : null}

      {editingGoal !== undefined ? (
        <EditSinkingFundDrawer
          goal={editingGoal}
          liquidSavingsBalancePaisa={sinkingFunds.liquidSavingsBalancePaisa}
          currentTotalAllocatedPaisa={sinkingFunds.totalAllocatedPaisa}
          onClose={() => {
            setEditingGoalId(null);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={confirmDelete !== null}
        title={`Delete ${confirmDelete?.name ?? 'goal'}?`}
        description="This moves the sinking fund goal to Trash (recoverable for 30 days) without changing any wallet balances."
        confirmLabel="Delete Goal"
        tone="danger"
        busy={busy}
        onCancel={() => {
          setConfirmDelete(null);
        }}
        onConfirm={() => {
          if (confirmDelete === null) return;
          setBusy(true);
          setActionError(null);
          void softDeleteSavingsGoal(getDefaultSyncOutbox(), getAppDb(), confirmDelete.id)
            .then(() => {
              setConfirmDelete(null);
            })
            .catch((err: unknown) => {
              setActionError(err instanceof Error ? err.message : 'Unable to delete goal.');
              setConfirmDelete(null);
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      />
    </section>
  );
});

import { useMemo, useState } from 'react';
import { computeCategoryCaps } from '../../../shared/accounting/analytics-and-tuition';
import type { Category, CategoryReallocation } from '../../../shared/schema';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EntityBadge } from '../../components/EntityIcons';
import {
  ArchiveIcon,
  ArrowDownIcon,
  ArrowLeftRightIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  GripVerticalIcon,
  PencilIcon,
  PinIcon,
  PlusIcon,
  TrashIcon,
} from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { useAccountingSnapshot } from '../../hooks/useFinPulseData';
import { useMonth } from '../../month/month-context';
import { usePrivacyMask } from '../../privacy/privacy-context';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import {
  CreateParentCategoryDrawer,
  CreateSubCategoryDrawer,
  EditParentCategoryDrawer,
  EditSubCategoryDrawer,
} from './CategoryDrawer';
import { CreateReallocationDrawer, EditReallocationDrawer } from './CategoryReallocationDrawer';
import {
  archiveOrDeleteCategory,
  getCategoryReferenceCount,
  listCategoryTree,
  reorderCategories,
  softDeleteCategoryReallocation,
  unarchiveCategory,
  updateCategory,
  type CategoryRole,
} from './category-service';

const ROLE_TABS: ReadonlyArray<{ id: CategoryRole; label: string }> = [
  { id: 'expense', label: 'Expense' },
  { id: 'income', label: 'Income' },
  { id: 'savings_investment', label: 'Savings / Inv.' },
];

export function CategoriesView() {
  const {
    state: { monthKey, monthLabel },
  } = useMonth();
  const {
    state: { isMasked },
  } = usePrivacyMask();
  const { data: snapshot } = useAccountingSnapshot();

  const [roleTab, setRoleTab] = useState<CategoryRole>('expense');
  const [showArchived, setShowArchived] = useState(false);
  const [createParentOpen, setCreateParentOpen] = useState(false);
  const [editingParent, setEditingParent] = useState<{
    category: Category;
    refCount: number;
  } | null>(null);
  const [addingSubForParent, setAddingSubForParent] = useState<Category | null>(null);
  const [editingSub, setEditingSub] = useState<{
    category: Category;
    parentName: string;
  } | null>(null);
  const [createReallocOpen, setCreateReallocOpen] = useState(false);
  const [editingRealloc, setEditingRealloc] = useState<CategoryReallocation | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{
    category: Category;
    refCount: number;
  } | null>(null);
  const [reallocConfirm, setReallocConfirm] = useState<CategoryReallocation | null>(null);
  const [dragState, setDragState] = useState<{
    scope: string; // 'parents' or parentId
    id: string;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const tree = useMemo(
    () => listCategoryTree(snapshot.categories, { includeArchived: true }),
    [snapshot.categories],
  );
  const roleTree = useMemo(
    () => tree.filter((node) => node.parent.role === roleTab),
    [tree, roleTab],
  );
  const activeParents = roleTree.filter((node) => !node.parent.isArchived);
  const archivedParents = roleTree.filter((node) => node.parent.isArchived);

  const categoryById = useMemo(
    () => new Map(snapshot.categories.filter((c) => c.deletedAt === null).map((c) => [c.id, c])),
    [snapshot.categories],
  );

  const monthCaps = useMemo(() => computeCategoryCaps(snapshot, monthKey), [snapshot, monthKey]);
  const capBySubId = useMemo(
    () => new Map(monthCaps.map((c) => [c.subCategoryId, c])),
    [monthCaps],
  );

  const monthReallocations = useMemo(
    () =>
      snapshot.categoryReallocations.filter((r) => r.deletedAt === null && r.monthKey === monthKey),
    [snapshot.categoryReallocations, monthKey],
  );

  const moveSibling = (siblings: readonly Category[], movingId: string, targetIndex: number) => {
    const currentIdx = siblings.findIndex((c) => c.id === movingId);
    if (
      currentIdx < 0 ||
      targetIndex < 0 ||
      targetIndex >= siblings.length ||
      currentIdx === targetIndex
    ) {
      return;
    }
    const nextIds = siblings.map((c) => c.id);
    const [moved] = nextIds.splice(currentIdx, 1);
    if (moved === undefined) {
      return;
    }
    nextIds.splice(targetIndex, 0, moved);
    setActionError(null);
    void reorderCategories(getDefaultSyncOutbox(), getAppDb(), nextIds).catch((err: unknown) => {
      setActionError(err instanceof Error ? err.message : 'Unable to reorder categories.');
    });
  };

  const handleOpenEditParent = (parent: Category) => {
    setActionError(null);
    void getCategoryReferenceCount(getAppDb(), parent.id)
      .then((refCount) => {
        setEditingParent({ category: parent, refCount });
      })
      .catch((err: unknown) => {
        setActionError(err instanceof Error ? err.message : 'Unable to inspect category.');
      });
  };

  const handleRequestArchiveOrDelete = (category: Category) => {
    setActionError(null);
    void getCategoryReferenceCount(getAppDb(), category.id)
      .then((refCount) => {
        setDeleteConfirm({ category, refCount });
      })
      .catch((err: unknown) => {
        setActionError(err instanceof Error ? err.message : 'Unable to inspect category.');
      });
  };

  const handleTogglePin = (sub: Category) => {
    setActionError(null);
    void updateCategory(getDefaultSyncOutbox(), getAppDb(), sub.id, {
      pinToHome: !sub.pinToHome,
    }).catch((err: unknown) => {
      setActionError(err instanceof Error ? err.message : 'Unable to update pin state.');
    });
  };

  const cappedOrAdjustedRows = monthCaps.filter(
    (c) =>
      c.baseCapPaisa !== null ||
      c.incomingReallocationsPaisa > 0 ||
      c.outgoingReallocationsPaisa > 0,
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">2-Level Categories</h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Organize parent &amp; sub-categories, pin daily items to Home, set optional caps, and
            archive safely.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setCreateReallocOpen(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            <ArrowLeftRightIcon className="h-3.5 w-3.5" />
            <span>Reallocate Cap</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateParentOpen(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <PlusIcon className="h-3.5 w-3.5" />
            <span>New Parent</span>
          </button>
        </div>
      </div>

      {/* Role Tabs */}
      <div
        role="tablist"
        aria-label="Category roles"
        className="inline-flex flex-wrap gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-1"
      >
        {ROLE_TABS.map((tab) => {
          const active = roleTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setRoleTab(tab.id);
              }}
              className={`h-8 rounded-lg px-3 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {actionError !== null ? (
        <p
          role="alert"
          className="rounded-xl border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-4 py-3 text-xs text-[var(--status-rose-fg)]"
        >
          {actionError}
        </p>
      ) : null}

      {/* Active 2-Level Category Tree */}
      {activeParents.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 py-5 text-center text-xs text-[var(--text-muted)]">
          No active {roleTab.replace('_', '/')} parent categories yet.
        </p>
      ) : (
        <div className="space-y-4">
          {activeParents.map((node, parentIdx) => {
            const parent = node.parent;
            const activeSubs = node.children.filter((c) => !c.isArchived);
            const archivedSubs = node.children.filter((c) => c.isArchived);
            const parentDragging = dragState?.scope === 'parents' && dragState.id === parent.id;

            return (
              <div
                key={parent.id}
                draggable
                inert={parentDragging || undefined}
                onDragStart={() => {
                  setDragState({ scope: 'parents', id: parent.id });
                }}
                onDragOver={(event) => {
                  if (dragState?.scope === 'parents') {
                    event.preventDefault();
                  }
                }}
                onDrop={() => {
                  if (dragState?.scope === 'parents' && dragState.id !== parent.id) {
                    moveSibling(
                      activeParents.map((n) => n.parent),
                      dragState.id,
                      parentIdx,
                    );
                  }
                  setDragState(null);
                }}
                onDragEnd={() => {
                  setDragState(null);
                }}
                className={`overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] transition-opacity ${
                  parentDragging ? 'opacity-40 select-none' : ''
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="hidden cursor-grab text-[var(--text-muted)] sm:inline-flex"
                    >
                      <GripVerticalIcon className="h-4 w-4" />
                    </span>
                    <EntityBadge icon={parent.icon} color={parent.color} size="sm" />
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {parent.name}
                      </h3>
                      <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        {activeSubs.length} active sub-categor
                        {activeSubs.length === 1 ? 'y' : 'ies'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={parentIdx === 0}
                      onClick={() => {
                        moveSibling(
                          activeParents.map((n) => n.parent),
                          parent.id,
                          parentIdx - 1,
                        );
                      }}
                      aria-label={`Move ${parent.name} up`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
                    >
                      <ArrowUpIcon className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={parentIdx === activeParents.length - 1}
                      onClick={() => {
                        moveSibling(
                          activeParents.map((n) => n.parent),
                          parent.id,
                          parentIdx + 1,
                        );
                      }}
                      aria-label={`Move ${parent.name} down`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
                    >
                      <ArrowDownIcon className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingSubForParent(parent);
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                    >
                      <PlusIcon className="h-3 w-3" />
                      <span>Sub</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleOpenEditParent(parent);
                      }}
                      aria-label={`Edit ${parent.name}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      <PencilIcon className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleRequestArchiveOrDelete(parent);
                      }}
                      aria-label={`Archive or delete ${parent.name}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--status-rose-bg)] hover:text-[var(--status-rose-fg)]"
                    >
                      <ArchiveIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <ul className="divide-y divide-[var(--border-subtle)]">
                  {activeSubs.map((sub, subIdx) => {
                    const cap = capBySubId.get(sub.id);
                    const subDragging = dragState?.scope === parent.id && dragState.id === sub.id;

                    return (
                      <li
                        key={sub.id}
                        draggable
                        inert={subDragging || undefined}
                        onDragStart={(event) => {
                          event.stopPropagation();
                          setDragState({ scope: parent.id, id: sub.id });
                        }}
                        onDragOver={(event) => {
                          if (dragState?.scope === parent.id) {
                            event.preventDefault();
                            event.stopPropagation();
                          }
                        }}
                        onDrop={(event) => {
                          event.stopPropagation();
                          if (dragState?.scope === parent.id && dragState.id !== sub.id) {
                            moveSibling(activeSubs, dragState.id, subIdx);
                          }
                          setDragState(null);
                        }}
                        onDragEnd={() => {
                          setDragState(null);
                        }}
                        className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 transition-opacity ${
                          subDragging ? 'opacity-40 select-none' : ''
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <span
                            aria-hidden="true"
                            className="hidden cursor-grab text-[var(--text-muted)] sm:inline-flex"
                          >
                            <GripVerticalIcon className="h-3.5 w-3.5" />
                          </span>
                          <EntityBadge icon={sub.icon} color={sub.color} size="sm" />
                          <div className="min-w-0">
                            <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                              {sub.name}
                            </span>
                            {sub.role === 'expense' &&
                            cap !== undefined &&
                            cap.effectiveCapPaisa !== null ? (
                              <p className="text-[11px] text-[var(--text-muted)]">
                                Cap ({monthKey}):{' '}
                                <MoneyAmount
                                  paisa={cap.effectiveCapPaisa}
                                  className="font-semibold text-[var(--text-secondary)]"
                                />
                                {cap.incomingReallocationsPaisa > 0 ||
                                cap.outgoingReallocationsPaisa > 0 ? (
                                  <span className="ml-1 text-[var(--status-slate-fg)]">
                                    (adjusted)
                                  </span>
                                ) : null}
                              </p>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              handleTogglePin(sub);
                            }}
                            aria-pressed={sub.pinToHome}
                            aria-label={`${sub.pinToHome ? 'Unpin' : 'Pin'} ${sub.name} ${sub.pinToHome ? 'from' : 'to'} Home`}
                            title={sub.pinToHome ? 'Pinned to Home' : 'Pin to Home'}
                            className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                              sub.pinToHome
                                ? 'bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                                : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <PinIcon className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={subIdx === 0}
                            onClick={() => {
                              moveSibling(activeSubs, sub.id, subIdx - 1);
                            }}
                            aria-label={`Move ${sub.name} up`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
                          >
                            <ArrowUpIcon className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={subIdx === activeSubs.length - 1}
                            onClick={() => {
                              moveSibling(activeSubs, sub.id, subIdx + 1);
                            }}
                            aria-label={`Move ${sub.name} down`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
                          >
                            <ArrowDownIcon className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSub({ category: sub, parentName: parent.name });
                            }}
                            aria-label={`Edit ${sub.name}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                          >
                            <PencilIcon className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              handleRequestArchiveOrDelete(sub);
                            }}
                            aria-label={`Archive or delete ${sub.name}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--status-rose-bg)] hover:text-[var(--status-rose-fg)]"
                          >
                            <ArchiveIcon className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    );
                  })}

                  {showArchived
                    ? archivedSubs.map((sub) => (
                        <li
                          key={sub.id}
                          className="flex items-center justify-between gap-2 bg-[var(--surface-panel)]/50 px-4 py-2 text-xs opacity-75"
                        >
                          <span className="truncate text-[var(--text-secondary)]">
                            {sub.name} (Archived)
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              void unarchiveCategory(
                                getDefaultSyncOutbox(),
                                getAppDb(),
                                sub.id,
                              ).catch((err: unknown) => {
                                setActionError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Unable to restore sub-category.',
                                );
                              });
                            }}
                            className="rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                          >
                            Restore
                          </button>
                        </li>
                      ))
                    : null}
                </ul>
              </div>
            );
          })}
        </div>
      )}

      {/* Archived Toggle */}
      {archivedParents.length > 0 || roleTree.some((n) => n.children.some((c) => c.isArchived)) ? (
        <div className="space-y-2.5">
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
            <span>{showArchived ? 'Hide Archived Categories' : 'Show Archived Categories'}</span>
          </button>

          {showArchived && archivedParents.length > 0 ? (
            <ul className="space-y-2">
              {archivedParents.map((node) => (
                <li
                  key={node.parent.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2.5 text-xs opacity-80"
                >
                  <span className="truncate font-medium text-[var(--text-secondary)]">
                    {node.parent.name} (Archived Parent)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void unarchiveCategory(
                        getDefaultSyncOutbox(),
                        getAppDb(),
                        node.parent.id,
                      ).catch((err: unknown) => {
                        setActionError(
                          err instanceof Error ? err.message : 'Unable to restore category.',
                        );
                      });
                    }}
                    className="rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  >
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {/* Single-Month Category Budget Reallocation */}
      <div className="space-y-3 border-t border-[var(--border-subtle)] pt-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Monthly Cap Reallocation — {monthLabel}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Shifts apply strictly to <strong>{monthKey}</strong> and revert automatically next
              month. Wallet balances are never touched.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setCreateReallocOpen(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            <PlusIcon className="h-3.5 w-3.5" />
            <span>Shift Cap</span>
          </button>
        </div>

        {monthReallocations.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] px-4 py-3 text-xs text-[var(--text-muted)]">
            No cap shifts recorded for {monthLabel}.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
            {monthReallocations.map((realloc) => {
              const fromName = categoryById.get(realloc.fromSubCategoryId)?.name ?? 'Archived';
              const toName = categoryById.get(realloc.toSubCategoryId)?.name ?? 'Archived';
              return (
                <li
                  key={realloc.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-[var(--text-primary)]">
                      {fromName} → {toName}
                    </p>
                    {realloc.note !== null ? (
                      <p className="mt-0.5 text-[var(--text-muted)]">{realloc.note}</p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <MoneyAmount
                      paisa={realloc.amountPaisa}
                      className="text-sm font-semibold text-[var(--status-slate-fg)]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setEditingRealloc(realloc);
                      }}
                      aria-label={`Edit reallocation from ${fromName} to ${toName}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      <PencilIcon className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReallocConfirm(realloc);
                      }}
                      aria-label={`Delete reallocation from ${fromName} to ${toName}`}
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

        {cappedOrAdjustedRows.length > 0 ? (
          <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
            <table className="w-full min-w-[460px] text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Sub-Category</th>
                  <th className="px-4 py-2.5 text-right font-medium">Base Cap</th>
                  <th className="px-4 py-2.5 text-right font-medium">In / Out</th>
                  <th className="px-4 py-2.5 text-right font-medium">Effective</th>
                  <th className="px-4 py-2.5 text-right font-medium">Spent</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {cappedOrAdjustedRows.map((row) => (
                  <tr key={row.subCategoryId}>
                    <td className="px-4 py-2.5 font-medium text-[var(--text-primary)]">
                      {row.name}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[var(--text-secondary)]">
                      {row.baseCapPaisa !== null ? <MoneyAmount paisa={row.baseCapPaisa} /> : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {row.incomingReallocationsPaisa > 0 ? (
                        <span
                          className={
                            isMasked
                              ? 'text-[var(--text-secondary)]'
                              : 'text-[var(--status-emerald-fg)]'
                          }
                        >
                          {isMasked ? null : '+'}
                          <MoneyAmount paisa={row.incomingReallocationsPaisa} />
                        </span>
                      ) : null}
                      {row.incomingReallocationsPaisa > 0 && row.outgoingReallocationsPaisa > 0
                        ? ' / '
                        : null}
                      {row.outgoingReallocationsPaisa > 0 ? (
                        <span
                          className={
                            isMasked
                              ? 'text-[var(--text-secondary)]'
                              : 'text-[var(--status-rose-fg)]'
                          }
                        >
                          {isMasked ? null : '-'}
                          <MoneyAmount paisa={row.outgoingReallocationsPaisa} />
                        </span>
                      ) : null}
                      {row.incomingReallocationsPaisa === 0 && row.outgoingReallocationsPaisa === 0
                        ? '—'
                        : null}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-[var(--text-primary)]">
                      {row.effectiveCapPaisa !== null ? (
                        <MoneyAmount paisa={row.effectiveCapPaisa} />
                      ) : (
                        '—'
                      )}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-medium ${
                        !isMasked && row.isOverspent
                          ? 'text-[var(--status-rose-fg)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      <MoneyAmount paisa={row.spentPaisa} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      {/* Drawers & Confirm Dialogs */}
      {createParentOpen ? (
        <CreateParentCategoryDrawer
          open
          defaultRole={roleTab}
          onClose={() => {
            setCreateParentOpen(false);
          }}
        />
      ) : null}

      {editingParent !== null ? (
        <EditParentCategoryDrawer
          category={editingParent.category}
          referenceCount={editingParent.refCount}
          onClose={() => {
            setEditingParent(null);
          }}
        />
      ) : null}

      {addingSubForParent !== null ? (
        <CreateSubCategoryDrawer
          parent={addingSubForParent}
          onClose={() => {
            setAddingSubForParent(null);
          }}
        />
      ) : null}

      {editingSub !== null ? (
        <EditSubCategoryDrawer
          category={editingSub.category}
          parentName={editingSub.parentName}
          onClose={() => {
            setEditingSub(null);
          }}
        />
      ) : null}

      {createReallocOpen ? (
        <CreateReallocationDrawer
          open
          monthKey={monthKey}
          monthLabel={monthLabel}
          categories={snapshot.categories}
          onClose={() => {
            setCreateReallocOpen(false);
          }}
        />
      ) : null}

      {editingRealloc !== null ? (
        <EditReallocationDrawer
          reallocation={editingRealloc}
          monthLabel={monthLabel}
          categories={snapshot.categories}
          onClose={() => {
            setEditingRealloc(null);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={deleteConfirm !== null}
        title={
          deleteConfirm !== null && deleteConfirm.refCount > 0
            ? `Archive ${deleteConfirm.category.name}?`
            : `Delete ${deleteConfirm?.category.name ?? 'category'}?`
        }
        description={
          deleteConfirm !== null && deleteConfirm.refCount > 0
            ? `Referenced by ${String(deleteConfirm.refCount)} record${deleteConfirm.refCount === 1 ? '' : 's'}. Archiving hides it from new entries while keeping historical reports intact.`
            : 'No records reference this category. Deleting moves it to Trash (recoverable for 30 days).'
        }
        confirmLabel={deleteConfirm !== null && deleteConfirm.refCount > 0 ? 'Archive' : 'Delete'}
        tone={deleteConfirm !== null && deleteConfirm.refCount > 0 ? 'primary' : 'danger'}
        busy={busy}
        onCancel={() => {
          setDeleteConfirm(null);
        }}
        onConfirm={() => {
          if (!deleteConfirm) {
            return;
          }
          setBusy(true);
          setActionError(null);
          void archiveOrDeleteCategory(
            getDefaultSyncOutbox(),
            getAppDb(),
            deleteConfirm.category.id,
          )
            .then(() => {
              setDeleteConfirm(null);
            })
            .catch((err: unknown) => {
              setActionError(err instanceof Error ? err.message : 'Unable to update category.');
              setDeleteConfirm(null);
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      />

      <ConfirmDialog
        open={reallocConfirm !== null}
        title="Remove Cap Reallocation?"
        description={`Removing this shift immediately restores both sub-categories' caps for ${monthLabel}.`}
        confirmLabel="Remove Shift"
        busy={busy}
        onCancel={() => {
          setReallocConfirm(null);
        }}
        onConfirm={() => {
          if (!reallocConfirm) {
            return;
          }
          setBusy(true);
          setActionError(null);
          void softDeleteCategoryReallocation(getDefaultSyncOutbox(), reallocConfirm.id)
            .then(() => {
              setReallocConfirm(null);
            })
            .catch((err: unknown) => {
              setActionError(err instanceof Error ? err.message : 'Unable to remove reallocation.');
              setReallocConfirm(null);
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      />
    </div>
  );
}

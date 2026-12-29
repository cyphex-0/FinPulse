import type { MonthKey } from '../../../shared/calendar';
import { GENERAL_SUBCATEGORY_NAME } from '../../../shared/constants';
import { assertSafePaisa, type Paisa } from '../../../shared/money';
import {
  validateCategoryDepth,
  type Category,
  type CategoryReallocation,
} from '../../../shared/schema';
import type { FinPulseDatabase } from '../../db';
import type { SyncOutbox, SyncedBatchWriteOp, SyncedRecordRef } from '../../sync/outbox';

export type CategoryRole = Category['role'];

export interface CategoryTreeNode {
  parent: Category;
  children: Category[];
}

export interface CreateParentCategoryInput {
  id?: string;
  generalSubCategoryId?: string;
  name: string;
  role: CategoryRole;
  icon: string;
  color: string;
  sortOrder?: number;
}

export interface CreateSubCategoryInput {
  id?: string;
  parentId: string;
  name: string;
  icon: string;
  color: string;
  sortOrder?: number;
  monthlyCapPaisa?: Paisa | null;
  pinToHome?: boolean;
}

export interface UpdateCategoryPatch {
  name?: string;
  role?: CategoryRole;
  icon?: string;
  color?: string;
  monthlyCapPaisa?: Paisa | null;
  pinToHome?: boolean;
}

export interface ArchiveOrDeleteCategoryResult {
  action: 'archived' | 'deleted';
  affectedIds: string[];
  autoCreatedGeneral: Category | null;
}

export interface CreateReallocationInput {
  id?: string;
  monthKey: MonthKey;
  fromSubCategoryId: string;
  toSubCategoryId: string;
  amountPaisa: Paisa;
  note?: string | null;
}

export interface UpdateReallocationPatch {
  fromSubCategoryId?: string;
  toSubCategoryId?: string;
  amountPaisa?: Paisa;
  note?: string | null;
}

export interface SelectableSubCategoryOptions {
  role?: CategoryRole | 'all';
  includeCategoryIds?: readonly string[];
}

export function listCategoryTree(
  categories: readonly Category[],
  options?: { includeArchived?: boolean },
): CategoryTreeNode[] {
  const includeArchived = options?.includeArchived ?? true;
  const live = categories.filter((c) => c.deletedAt === null);
  const parents = live
    .filter((c) => c.parentId === null && (includeArchived || !c.isArchived))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  const childrenByParent = new Map<string, Category[]>();
  for (const cat of live) {
    if (cat.parentId === null) {
      continue;
    }
    if (!includeArchived && cat.isArchived) {
      continue;
    }
    const bucket = childrenByParent.get(cat.parentId);
    if (bucket) {
      bucket.push(cat);
    } else {
      childrenByParent.set(cat.parentId, [cat]);
    }
  }

  return parents.map((parent) => ({
    parent,
    children: (childrenByParent.get(parent.id) ?? []).sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
    ),
  }));
}

export function getSelectableSubCategories(
  categories: readonly Category[],
  options?: SelectableSubCategoryOptions,
): Category[] {
  const roleFilter = options?.role ?? 'all';
  const includeSet = new Set(options?.includeCategoryIds ?? []);
  const live = categories.filter((c) => c.deletedAt === null);
  const parentsById = new Map(live.filter((c) => c.parentId === null).map((p) => [p.id, p]));

  return live
    .filter((c) => {
      if (c.parentId === null) {
        return false;
      }
      if (roleFilter !== 'all' && c.role !== roleFilter) {
        return false;
      }
      if (includeSet.has(c.id)) {
        return true;
      }
      const parent = parentsById.get(c.parentId);
      return !c.isArchived && parent !== undefined && !parent.isArchived;
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

function normalizeName(raw: string, label: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error(`${label} cannot be empty.`);
  }
  if (trimmed.length > 100) {
    throw new Error(`${label} must be 100 characters or fewer.`);
  }
  return trimmed;
}

function normalizeCap(cap: Paisa | null | undefined): Paisa | null {
  if (cap === undefined || cap === null) {
    return null;
  }
  const safe = assertSafePaisa(cap, 'Monthly cap');
  if (safe < 0) {
    throw new Error('Monthly cap cannot be negative.');
  }
  return safe;
}

async function countReferencesForCategoryIds(
  db: FinPulseDatabase,
  targetIds: ReadonlySet<string>,
): Promise<number> {
  if (targetIds.size === 0) {
    return 0;
  }
  const [txs, splits, rules, templates, reallocs] = await Promise.all([
    db.transactions.toArray(),
    db.transactionSplits.toArray(),
    db.recurringRules.toArray(),
    db.quickTemplates.toArray(),
    db.categoryReallocations.toArray(),
  ]);

  let count = 0;
  for (const tx of txs) {
    if (tx.deletedAt === null && tx.subCategoryId !== null && targetIds.has(tx.subCategoryId)) {
      count += 1;
    }
  }
  for (const sp of splits) {
    if (sp.deletedAt === null && targetIds.has(sp.subCategoryId)) {
      count += 1;
    }
  }
  for (const rule of rules) {
    if (rule.deletedAt === null && targetIds.has(rule.subCategoryId)) {
      count += 1;
    }
  }
  for (const tpl of templates) {
    if (tpl.deletedAt === null && targetIds.has(tpl.subCategoryId)) {
      count += 1;
    }
  }
  for (const realloc of reallocs) {
    if (
      realloc.deletedAt === null &&
      (targetIds.has(realloc.fromSubCategoryId) || targetIds.has(realloc.toSubCategoryId))
    ) {
      count += 1;
    }
  }
  return count;
}

export async function getCategoryReferenceCount(
  db: FinPulseDatabase,
  categoryId: string,
): Promise<number> {
  const all = await db.categories.toArray();
  const target = all.find((c) => c.id === categoryId && c.deletedAt === null);
  if (!target) {
    return 0;
  }
  const targetIds = new Set<string>([categoryId]);
  if (target.parentId === null) {
    for (const cat of all) {
      if (cat.parentId === categoryId && cat.deletedAt === null) {
        targetIds.add(cat.id);
      }
    }
  }
  return countReferencesForCategoryIds(db, targetIds);
}

function makeGeneralChildDraft(parent: {
  id: string;
  role: CategoryRole;
  color: string;
}): SyncedBatchWriteOp {
  return {
    table: 'categories',
    record: {
      id: crypto.randomUUID(),
      name: GENERAL_SUBCATEGORY_NAME,
      parentId: parent.id,
      role: parent.role,
      icon: 'circle',
      color: parent.color,
      sortOrder: 0,
      monthlyCapPaisa: null,
      pinToHome: false,
      isArchived: false,
    },
  };
}

export async function createParentCategory(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: CreateParentCategoryInput,
): Promise<{ parent: Category; generalSubCategory: Category }> {
  const name = normalizeName(input.name, 'Category name');
  const existing = (await db.categories.toArray()).filter(
    (c) => c.deletedAt === null && c.parentId === null,
  );
  const nextSort =
    input.sortOrder ??
    (existing.length > 0 ? Math.max(...existing.map((c) => c.sortOrder)) + 1 : 0);

  const parentId = input.id ?? crypto.randomUUID();
  const generalId = input.generalSubCategoryId ?? crypto.randomUUID();

  const written = await outbox.putSyncedRecordsBatch([
    {
      table: 'categories',
      record: {
        id: parentId,
        name,
        parentId: null,
        role: input.role,
        icon: input.icon.trim() || 'circle',
        color: input.color.trim() || '#64748b',
        sortOrder: nextSort,
        monthlyCapPaisa: null,
        pinToHome: false,
        isArchived: false,
      },
    },
    {
      table: 'categories',
      record: {
        id: generalId,
        name: GENERAL_SUBCATEGORY_NAME,
        parentId,
        role: input.role,
        icon: 'circle',
        color: input.color.trim() || '#64748b',
        sortOrder: 0,
        monthlyCapPaisa: null,
        pinToHome: false,
        isArchived: false,
      },
    },
  ]);

  return {
    parent: written[0]?.record as Category,
    generalSubCategory: written[1]?.record as Category,
  };
}

export async function createSubCategory(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: CreateSubCategoryInput,
): Promise<Category> {
  const name = normalizeName(input.name, 'Sub-category name');
  const live = (await db.categories.toArray()).filter((c) => c.deletedAt === null);
  const byId = new Map(live.map((c) => [c.id, c]));

  const depthCheck = validateCategoryDepth(input.parentId, byId);
  if (!depthCheck.ok) {
    throw new Error(depthCheck.error ?? 'Categories cannot exceed 2 levels.');
  }
  const parent = byId.get(input.parentId);
  if (!parent) {
    throw new Error('Parent category not found.');
  }

  const siblings = live.filter((c) => c.parentId === input.parentId);
  const nextSort =
    input.sortOrder ??
    (siblings.length > 0 ? Math.max(...siblings.map((c) => c.sortOrder)) + 1 : 0);

  return outbox.putSyncedRecord('categories', {
    id: input.id ?? crypto.randomUUID(),
    name,
    parentId: parent.id,
    role: parent.role,
    icon: input.icon.trim() || 'circle',
    color: input.color.trim() || parent.color,
    sortOrder: nextSort,
    monthlyCapPaisa: parent.role === 'expense' ? normalizeCap(input.monthlyCapPaisa) : null,
    pinToHome: input.pinToHome ?? false,
    isArchived: false,
  });
}

export async function updateCategory(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  categoryId: string,
  patch: UpdateCategoryPatch,
): Promise<Category> {
  const live = (await db.categories.toArray()).filter((c) => c.deletedAt === null);
  const existing = live.find((c) => c.id === categoryId);
  if (!existing) {
    throw new Error('Category not found.');
  }

  const nextName =
    patch.name !== undefined ? normalizeName(patch.name, 'Category name') : existing.name;
  const nextIcon = patch.icon !== undefined ? patch.icon.trim() || existing.icon : existing.icon;
  const nextColor =
    patch.color !== undefined ? patch.color.trim() || existing.color : existing.color;
  const nextPin = existing.parentId !== null ? (patch.pinToHome ?? existing.pinToHome) : false;

  if (existing.parentId !== null) {
    if (patch.role !== undefined && patch.role !== existing.role) {
      throw new Error('Sub-category role is inherited from its parent category.');
    }
    const nextCap =
      existing.role === 'expense'
        ? patch.monthlyCapPaisa !== undefined
          ? normalizeCap(patch.monthlyCapPaisa)
          : existing.monthlyCapPaisa
        : null;
    return outbox.putSyncedRecord('categories', {
      ...existing,
      name: nextName,
      icon: nextIcon,
      color: nextColor,
      monthlyCapPaisa: nextCap,
      pinToHome: nextPin,
    });
  }

  // Parent category update
  const nextRole = patch.role ?? existing.role;
  const roleChanged = nextRole !== existing.role;
  const children = live.filter((c) => c.parentId === existing.id);

  if (roleChanged) {
    const scopeIds = new Set<string>([existing.id, ...children.map((c) => c.id)]);
    const refCount = await countReferencesForCategoryIds(db, scopeIds);
    if (refCount > 0) {
      throw new Error(
        'Cannot change category role because this category or one of its sub-categories is already referenced by existing records.',
      );
    }

    const ops: SyncedBatchWriteOp[] = [
      {
        table: 'categories',
        record: {
          ...existing,
          name: nextName,
          role: nextRole,
          icon: nextIcon,
          color: nextColor,
        },
      },
      ...children.map((child): SyncedBatchWriteOp => ({
        table: 'categories',
        record: {
          ...child,
          role: nextRole,
          monthlyCapPaisa: nextRole === 'expense' ? child.monthlyCapPaisa : null,
        },
      })),
    ];
    const written = await outbox.putSyncedRecordsBatch(ops);
    return written[0]?.record as Category;
  }

  return outbox.putSyncedRecord('categories', {
    ...existing,
    name: nextName,
    icon: nextIcon,
    color: nextColor,
  });
}

export async function reorderCategories(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  orderedSiblingIds: readonly string[],
): Promise<Category[]> {
  if (orderedSiblingIds.length === 0) {
    return [];
  }
  const live = (await db.categories.toArray()).filter((c) => c.deletedAt === null);
  const byId = new Map(live.map((c) => [c.id, c]));
  const ops: SyncedBatchWriteOp[] = [];
  let expectedParent: string | null | undefined;

  for (let i = 0; i < orderedSiblingIds.length; i += 1) {
    const id = orderedSiblingIds[i];
    if (id === undefined) {
      continue;
    }
    const cat = byId.get(id);
    if (!cat) {
      throw new Error('Cannot reorder a missing category.');
    }
    if (expectedParent === undefined) {
      expectedParent = cat.parentId;
    } else if (cat.parentId !== expectedParent) {
      throw new Error('Can only reorder categories within the same parent level.');
    }
    if (cat.sortOrder !== i) {
      ops.push({
        table: 'categories',
        record: { ...cat, sortOrder: i },
      });
    }
  }

  if (ops.length === 0) {
    return orderedSiblingIds
      .map((id) => byId.get(id))
      .filter((c): c is Category => c !== undefined);
  }
  const written = await outbox.putSyncedRecordsBatch(ops);
  return written.map((w) => w.record as Category);
}

export async function archiveOrDeleteCategory(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  categoryId: string,
): Promise<ArchiveOrDeleteCategoryResult> {
  const live = (await db.categories.toArray()).filter((c) => c.deletedAt === null);
  const target = live.find((c) => c.id === categoryId);
  if (!target) {
    throw new Error('Category not found.');
  }

  if (target.parentId === null) {
    const children = live.filter((c) => c.parentId === target.id);
    const scopeIds = new Set<string>([target.id, ...children.map((c) => c.id)]);
    const refCount = await countReferencesForCategoryIds(db, scopeIds);

    if (refCount > 0) {
      const ops: SyncedBatchWriteOp[] = [
        { table: 'categories', record: { ...target, isArchived: true } },
        ...children
          .filter((c) => !c.isArchived)
          .map((c): SyncedBatchWriteOp => ({
            table: 'categories',
            record: { ...c, isArchived: true },
          })),
      ];
      await outbox.putSyncedRecordsBatch(ops);
      return {
        action: 'archived',
        affectedIds: ops.map((op) => op.record.id),
        autoCreatedGeneral: null,
      };
    }

    const refs: SyncedRecordRef[] = [
      ...children.map((c): SyncedRecordRef => ({ table: 'categories', id: c.id })),
      { table: 'categories', id: target.id },
    ];
    await outbox.softDeleteSyncedRecordsBatch(refs);
    return {
      action: 'deleted',
      affectedIds: refs.map((r) => r.id),
      autoCreatedGeneral: null,
    };
  }

  // Sub-category archive or delete
  const parent = live.find((c) => c.id === target.parentId);
  const activeSiblings = live.filter(
    (c) => c.parentId === target.parentId && !c.isArchived && c.id !== target.id,
  );
  const isSoleActiveChild =
    parent !== undefined && !parent.isArchived && activeSiblings.length === 0;
  const refCount = await countReferencesForCategoryIds(db, new Set([target.id]));

  if (isSoleActiveChild && target.name === GENERAL_SUBCATEGORY_NAME) {
    throw new Error(
      'Cannot archive or delete "General" while it is the last active sub-category of this parent.',
    );
  }

  if (refCount > 0) {
    const ops: SyncedBatchWriteOp[] = [
      { table: 'categories', record: { ...target, isArchived: true } },
    ];
    let generalOp: SyncedBatchWriteOp | null = null;
    if (isSoleActiveChild) {
      generalOp = makeGeneralChildDraft(parent);
      ops.push(generalOp);
    }
    const written = await outbox.putSyncedRecordsBatch(ops);
    const autoCreatedGeneral =
      generalOp !== null ? (written[written.length - 1]?.record as Category) : null;
    return {
      action: 'archived',
      affectedIds: [target.id],
      autoCreatedGeneral,
    };
  }

  await outbox.softDeleteSyncedRecord('categories', target.id);
  let autoCreatedGeneral: Category | null = null;
  if (isSoleActiveChild) {
    const generalOp = makeGeneralChildDraft(parent);
    const written = await outbox.putSyncedRecordsBatch([generalOp]);
    autoCreatedGeneral = written[0]?.record as Category;
  }

  return {
    action: 'deleted',
    affectedIds: [target.id],
    autoCreatedGeneral,
  };
}

export async function unarchiveCategory(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  categoryId: string,
): Promise<Category[]> {
  const live = (await db.categories.toArray()).filter((c) => c.deletedAt === null);
  const target = live.find((c) => c.id === categoryId);
  if (!target) {
    throw new Error('Category not found.');
  }

  const ops: SyncedBatchWriteOp[] = [];
  if (target.parentId !== null) {
    const parent = live.find((c) => c.id === target.parentId);
    if (parent && parent.isArchived) {
      ops.push({ table: 'categories', record: { ...parent, isArchived: false } });
    }
  }
  ops.push({ table: 'categories', record: { ...target, isArchived: false } });
  const written = await outbox.putSyncedRecordsBatch(ops);
  return written.map((w) => w.record as Category);
}

async function validateReallocationSubCategories(
  db: FinPulseDatabase,
  fromSubCategoryId: string,
  toSubCategoryId: string,
): Promise<void> {
  if (fromSubCategoryId === toSubCategoryId) {
    throw new Error('Choose two different sub-categories to reallocate budget.');
  }
  const live = (await db.categories.toArray()).filter((c) => c.deletedAt === null);
  const fromCat = live.find((c) => c.id === fromSubCategoryId);
  const toCat = live.find((c) => c.id === toSubCategoryId);
  if (!fromCat || fromCat.parentId === null || fromCat.role !== 'expense') {
    throw new Error('Source must be a valid expense sub-category.');
  }
  if (!toCat || toCat.parentId === null || toCat.role !== 'expense') {
    throw new Error('Destination must be a valid expense sub-category.');
  }
}

export async function createCategoryReallocation(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  input: CreateReallocationInput,
): Promise<CategoryReallocation> {
  const amountPaisa = assertSafePaisa(input.amountPaisa, 'Reallocation amount');
  if (amountPaisa <= 0) {
    throw new Error('Reallocation amount must be greater than 0.');
  }
  await validateReallocationSubCategories(db, input.fromSubCategoryId, input.toSubCategoryId);

  return outbox.putSyncedRecord('categoryReallocations', {
    id: input.id ?? crypto.randomUUID(),
    monthKey: input.monthKey,
    fromSubCategoryId: input.fromSubCategoryId,
    toSubCategoryId: input.toSubCategoryId,
    amountPaisa,
    note: input.note !== undefined && input.note !== null ? input.note.trim() || null : null,
  });
}

export async function updateCategoryReallocation(
  outbox: SyncOutbox,
  db: FinPulseDatabase,
  reallocationId: string,
  patch: UpdateReallocationPatch,
): Promise<CategoryReallocation> {
  const existing = await db.categoryReallocations.get(reallocationId);
  if (!existing || existing.deletedAt !== null) {
    throw new Error('Reallocation entry not found.');
  }

  const nextFrom = patch.fromSubCategoryId ?? existing.fromSubCategoryId;
  const nextTo = patch.toSubCategoryId ?? existing.toSubCategoryId;
  const nextAmount =
    patch.amountPaisa !== undefined
      ? assertSafePaisa(patch.amountPaisa, 'Reallocation amount')
      : existing.amountPaisa;
  if (nextAmount <= 0) {
    throw new Error('Reallocation amount must be greater than 0.');
  }
  await validateReallocationSubCategories(db, nextFrom, nextTo);

  return outbox.putSyncedRecord('categoryReallocations', {
    ...existing,
    fromSubCategoryId: nextFrom,
    toSubCategoryId: nextTo,
    amountPaisa: nextAmount,
    note:
      patch.note !== undefined
        ? patch.note !== null
          ? patch.note.trim() || null
          : null
        : existing.note,
  });
}

export async function softDeleteCategoryReallocation(
  outbox: SyncOutbox,
  reallocationId: string,
): Promise<CategoryReallocation | null> {
  return outbox.softDeleteSyncedRecord('categoryReallocations', reallocationId);
}

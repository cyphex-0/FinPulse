import type { Category } from '../../shared/schema';
import {
  getSelectableSubCategories,
  type CategoryRole,
} from '../features/categories/category-service';

export interface SubCategoryPickerProps {
  id: string;
  name: string;
  label: string;
  categories: readonly Category[];
  value: string;
  onChange: (subCategoryId: string) => void;
  role?: CategoryRole | 'all';
  includeCategoryIds?: readonly string[];
  excludeCategoryIds?: readonly string[];
  allowEmpty?: boolean;
  emptyLabel?: string;
  disabled?: boolean;
  error?: string | null;
}

/**
 * Reusable 2-level Sub-Category Picker (exported for Phases 6–9).
 * Groups sub-categories under Parent `<optgroup>`s and excludes archived items
 * unless explicitly included via `includeCategoryIds` (for editing historical rows).
 */
export function SubCategoryPicker({
  id,
  name,
  label,
  categories,
  value,
  onChange,
  role = 'all',
  includeCategoryIds,
  excludeCategoryIds,
  allowEmpty = false,
  emptyLabel = 'Select sub-category…',
  disabled = false,
  error = null,
}: SubCategoryPickerProps) {
  const excludeSet = new Set(excludeCategoryIds ?? []);
  const selectable = getSelectableSubCategories(categories, {
    role,
    ...(includeCategoryIds !== undefined ? { includeCategoryIds } : {}),
  }).filter((sub) => !excludeSet.has(sub.id));

  const parentsById = new Map(
    categories.filter((c) => c.deletedAt === null && c.parentId === null).map((p) => [p.id, p]),
  );

  const groups: Array<{ parentId: string; parentName: string; items: Category[] }> = [];
  const groupMap = new Map<string, { parentId: string; parentName: string; items: Category[] }>();

  for (const sub of selectable) {
    const parentId = sub.parentId ?? 'other';
    const parent = parentsById.get(parentId);
    let group = groupMap.get(parentId);
    if (!group) {
      group = {
        parentId,
        parentName: parent?.name ?? 'Categories',
        items: [],
      };
      groupMap.set(parentId, group);
      groups.push(group);
    }
    group.items.push(sub);
  }

  groups.sort((a, b) => {
    const pa = parentsById.get(a.parentId)?.sortOrder ?? 999;
    const pb = parentsById.get(b.parentId)?.sortOrder ?? 999;
    return pa - pb || a.parentName.localeCompare(b.parentName);
  });

  const errorId = `${id}-error`;

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-xs font-medium text-[var(--text-secondary)]">
        {label}
      </label>
      <select
        id={id}
        name={name}
        value={value}
        disabled={disabled}
        aria-invalid={error !== null ? true : undefined}
        aria-describedby={error !== null ? errorId : undefined}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={`h-10 w-full rounded-lg border bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] transition-colors disabled:opacity-50 ${
          error !== null
            ? 'border-[var(--status-rose-border)]'
            : 'border-[var(--border-strong)] hover:border-[var(--text-muted)]'
        }`}
      >
        {allowEmpty ? <option value="">{emptyLabel}</option> : null}
        {groups.map((group) => (
          <optgroup key={group.parentId} label={group.parentName}>
            {group.items.map((sub) => (
              <option key={sub.id} value={sub.id}>
                {sub.name}
                {sub.isArchived ? ' (Archived)' : ''}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {error !== null ? (
        <p id={errorId} role="alert" className="text-xs text-[var(--status-rose-fg)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

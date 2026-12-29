import { useState } from 'react';
import type { Paisa } from '../../../shared/money';
import type { Category } from '../../../shared/schema';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { DrawerFrame } from '../../components/DrawerFrame';
import { IconColorPicker } from '../../components/IconColorPicker';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import {
  createParentCategory,
  createSubCategory,
  updateCategory,
  type CategoryRole,
} from './category-service';

const ROLE_OPTIONS: ReadonlyArray<{ id: CategoryRole; label: string; hint: string }> = [
  { id: 'expense', label: 'Expense', hint: 'Spending & bills' },
  { id: 'income', label: 'Income', hint: 'Tuition, salary & profit' },
  { id: 'savings_investment', label: 'Savings / Inv.', hint: 'Wealth containers' },
];

export function CreateParentCategoryDrawer({
  open,
  defaultRole,
  onClose,
}: {
  open: boolean;
  defaultRole: CategoryRole;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [role, setRole] = useState<CategoryRole>(defaultRole);
  const [icon, setIcon] = useState('wallet');
  const [color, setColor] = useState(
    defaultRole === 'income'
      ? '#10b981'
      : defaultRole === 'savings_investment'
        ? '#059669'
        : '#64748b',
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = 'create-parent-category-form';

  if (!open) {
    return null;
  }

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="New Parent Category"
      description='Automatically includes a "General" sub-category so entries always have a valid child.'
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            disabled={busy}
            className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Creating…' : 'Create Category'}
          </button>
        </div>
      }
    >
      <form
        id={formId}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim().length === 0) {
            setError('Enter a category name.');
            return;
          }
          setBusy(true);
          setError(null);
          void createParentCategory(getDefaultSyncOutbox(), getAppDb(), {
            name,
            role,
            icon,
            color,
          })
            .then(() => {
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to create category.');
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      >
        <div className="space-y-1.5">
          <label
            htmlFor={`${formId}-name`}
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Category Name
          </label>
          <input
            id={`${formId}-name`}
            name="name"
            type="text"
            autoComplete="off"
            maxLength={100}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
            placeholder="e.g. Campus Life…"
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70"
          />
        </div>

        <div className="space-y-2">
          <span className="block text-xs font-medium text-[var(--text-secondary)]">Role</span>
          <div role="radiogroup" aria-label="Category role" className="grid grid-cols-3 gap-2">
            {ROLE_OPTIONS.map((opt) => {
              const selected = role === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    setRole(opt.id);
                  }}
                  className={`min-h-[48px] rounded-lg border px-2 py-2 text-center text-xs transition-colors ${
                    selected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <span className="block font-semibold">{opt.label}</span>
                  <span className="block text-[10px] opacity-80">{opt.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        <IconColorPicker
          icon={icon}
          color={color}
          onIconChange={setIcon}
          onColorChange={setColor}
        />

        {error !== null ? (
          <p
            role="alert"
            className="rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
          >
            {error}
          </p>
        ) : null}
      </form>
    </DrawerFrame>
  );
}

export function EditParentCategoryDrawer({
  category,
  referenceCount,
  onClose,
}: {
  category: Category;
  referenceCount: number;
  onClose: () => void;
}) {
  const [name, setName] = useState(category.name);
  const [role, setRole] = useState<CategoryRole>(category.role);
  const [icon, setIcon] = useState(category.icon);
  const [color, setColor] = useState(category.color);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = 'edit-parent-category-form';

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="Edit Parent Category"
      description={
        referenceCount > 0
          ? 'Role is locked because existing records reference this category or its sub-categories.'
          : 'Changing the role cascades automatically to all sub-categories under this parent.'
      }
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            disabled={busy}
            className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      }
    >
      <form
        id={formId}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim().length === 0) {
            setError('Enter a category name.');
            return;
          }
          setBusy(true);
          setError(null);
          void updateCategory(getDefaultSyncOutbox(), getAppDb(), category.id, {
            name,
            role,
            icon,
            color,
          })
            .then(() => {
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to update category.');
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      >
        <div className="space-y-1.5">
          <label
            htmlFor={`${formId}-name`}
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Category Name
          </label>
          <input
            id={`${formId}-name`}
            name="name"
            type="text"
            autoComplete="off"
            maxLength={100}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
          />
        </div>

        <div className="space-y-2">
          <span className="block text-xs font-medium text-[var(--text-secondary)]">Role</span>
          <div role="radiogroup" aria-label="Category role" className="grid grid-cols-3 gap-2">
            {ROLE_OPTIONS.map((opt) => {
              const selected = role === opt.id;
              const disabled = referenceCount > 0 && opt.id !== category.role;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={disabled}
                  onClick={() => {
                    setRole(opt.id);
                  }}
                  className={`min-h-[48px] rounded-lg border px-2 py-2 text-center text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                    selected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <span className="block font-semibold">{opt.label}</span>
                  <span className="block text-[10px] opacity-80">{opt.hint}</span>
                </button>
              );
            })}
          </div>
          {referenceCount > 0 ? (
            <p className="text-[11px] text-[var(--status-amber-fg)]">
              Referenced by {referenceCount} record{referenceCount === 1 ? '' : 's'} — role change
              is disabled to keep accounting history consistent.
            </p>
          ) : null}
        </div>

        <IconColorPicker
          icon={icon}
          color={color}
          onIconChange={setIcon}
          onColorChange={setColor}
        />

        {error !== null ? (
          <p
            role="alert"
            className="rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
          >
            {error}
          </p>
        ) : null}
      </form>
    </DrawerFrame>
  );
}

export function CreateSubCategoryDrawer({
  parent,
  onClose,
}: {
  parent: Category;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [icon, setIcon] = useState(parent.icon);
  const [color, setColor] = useState(parent.color);
  const [capText, setCapText] = useState('');
  const [pinToHome, setPinToHome] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = 'create-sub-category-form';

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="New Sub-Category"
      description={`Added under ${parent.name} (inherits ${parent.role.replace('_', '/')} role).`}
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            disabled={busy}
            className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Creating…' : 'Create Sub-Category'}
          </button>
        </div>
      }
    >
      <form
        id={formId}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim().length === 0) {
            setError('Enter a sub-category name.');
            return;
          }
          let monthlyCapPaisa: Paisa | null = null;
          if (parent.role === 'expense' && capText.trim().length > 0) {
            const parsed = parseAmountInputText(capText, { allowEmpty: true, allowZero: true });
            if (parsed.error !== null) {
              setError(parsed.error);
              return;
            }
            monthlyCapPaisa = parsed.paisa;
          }
          setBusy(true);
          setError(null);
          void createSubCategory(getDefaultSyncOutbox(), getAppDb(), {
            parentId: parent.id,
            name,
            icon,
            color,
            monthlyCapPaisa,
            pinToHome,
          })
            .then(() => {
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to create sub-category.');
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      >
        <div className="space-y-1.5">
          <label
            htmlFor={`${formId}-name`}
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Sub-Category Name
          </label>
          <input
            id={`${formId}-name`}
            name="name"
            type="text"
            autoComplete="off"
            maxLength={100}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
            placeholder="e.g. Snacks, Rickshaw…"
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70"
          />
        </div>

        {parent.role === 'expense' ? (
          <AmountInput
            id={`${formId}-cap`}
            name="monthlyCap"
            label="Optional Monthly Cap"
            value={capText}
            allowEmpty
            allowZero
            placeholder="No cap…"
            helperText="Base monthly cap; can be temporarily reallocated for a single month."
            onChange={setCapText}
          />
        ) : null}

        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3.5 py-3 text-xs font-medium text-[var(--text-primary)]">
          <span>Pin to Home Quick-Add Grid</span>
          <input
            type="checkbox"
            name="pinToHome"
            checked={pinToHome}
            onChange={(event) => {
              setPinToHome(event.target.checked);
            }}
            className="h-4 w-4 rounded accent-[var(--accent)]"
          />
        </label>

        <IconColorPicker
          icon={icon}
          color={color}
          onIconChange={setIcon}
          onColorChange={setColor}
        />

        {error !== null ? (
          <p
            role="alert"
            className="rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
          >
            {error}
          </p>
        ) : null}
      </form>
    </DrawerFrame>
  );
}

export function EditSubCategoryDrawer({
  category,
  parentName,
  onClose,
}: {
  category: Category;
  parentName: string;
  onClose: () => void;
}) {
  const [name, setName] = useState(category.name);
  const [icon, setIcon] = useState(category.icon);
  const [color, setColor] = useState(category.color);
  const [capText, setCapText] = useState(formatPaisaForInput(category.monthlyCapPaisa));
  const [pinToHome, setPinToHome] = useState(category.pinToHome);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = 'edit-sub-category-form';

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="Edit Sub-Category"
      description={`Under ${parentName} (inherits ${category.role.replace('_', '/')} role).`}
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            disabled={busy}
            className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      }
    >
      <form
        id={formId}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim().length === 0) {
            setError('Enter a sub-category name.');
            return;
          }
          let monthlyCapPaisa: Paisa | null = null;
          if (category.role === 'expense' && capText.trim().length > 0) {
            const parsed = parseAmountInputText(capText, { allowEmpty: true, allowZero: true });
            if (parsed.error !== null) {
              setError(parsed.error);
              return;
            }
            monthlyCapPaisa = parsed.paisa;
          }
          setBusy(true);
          setError(null);
          void updateCategory(getDefaultSyncOutbox(), getAppDb(), category.id, {
            name,
            icon,
            color,
            monthlyCapPaisa,
            pinToHome,
          })
            .then(() => {
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to update sub-category.');
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      >
        <div className="space-y-1.5">
          <label
            htmlFor={`${formId}-name`}
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Sub-Category Name
          </label>
          <input
            id={`${formId}-name`}
            name="name"
            type="text"
            autoComplete="off"
            maxLength={100}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
          />
        </div>

        {category.role === 'expense' ? (
          <AmountInput
            id={`${formId}-cap`}
            name="monthlyCap"
            label="Optional Monthly Cap"
            value={capText}
            allowEmpty
            allowZero
            placeholder="No cap…"
            onChange={setCapText}
          />
        ) : null}

        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3.5 py-3 text-xs font-medium text-[var(--text-primary)]">
          <span>Pin to Home Quick-Add Grid</span>
          <input
            type="checkbox"
            name="pinToHome"
            checked={pinToHome}
            onChange={(event) => {
              setPinToHome(event.target.checked);
            }}
            className="h-4 w-4 rounded accent-[var(--accent)]"
          />
        </label>

        <IconColorPicker
          icon={icon}
          color={color}
          onIconChange={setIcon}
          onColorChange={setColor}
        />

        {error !== null ? (
          <p
            role="alert"
            className="rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
          >
            {error}
          </p>
        ) : null}
      </form>
    </DrawerFrame>
  );
}

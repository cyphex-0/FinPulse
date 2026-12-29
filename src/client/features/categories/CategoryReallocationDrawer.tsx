import { useState } from 'react';
import type { MonthKey } from '../../../shared/calendar';
import type { Category, CategoryReallocation } from '../../../shared/schema';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { DrawerFrame } from '../../components/DrawerFrame';
import { SubCategoryPicker } from '../../components/SubCategoryPicker';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import {
  createCategoryReallocation,
  getSelectableSubCategories,
  updateCategoryReallocation,
} from './category-service';

export function CreateReallocationDrawer({
  open,
  monthKey,
  monthLabel,
  categories,
  onClose,
}: {
  open: boolean;
  monthKey: MonthKey;
  monthLabel: string;
  categories: readonly Category[];
  onClose: () => void;
}) {
  const selectable = getSelectableSubCategories(categories, { role: 'expense' });
  const [fromId, setFromId] = useState(selectable[0]?.id ?? '');
  const [toId, setToId] = useState(selectable[1]?.id ?? '');
  const [amountText, setAmountText] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = 'create-reallocation-form';

  if (!open) {
    return null;
  }

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="Reallocate Monthly Cap"
      description={`Applies to ${monthLabel} (${monthKey}) only. Automatically resets next month with zero wallet impact.`}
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
            disabled={busy || selectable.length < 2}
            className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Save Reallocation'}
          </button>
        </div>
      }
    >
      <form
        id={formId}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = parseAmountInputText(amountText, { allowZero: false });
          if (parsed.error !== null || parsed.paisa === null) {
            setError(parsed.error ?? 'Enter a positive amount.');
            return;
          }
          setBusy(true);
          setError(null);
          void createCategoryReallocation(getDefaultSyncOutbox(), getAppDb(), {
            monthKey,
            fromSubCategoryId: fromId,
            toSubCategoryId: toId,
            amountPaisa: parsed.paisa,
            note: note || null,
          })
            .then(() => {
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to save reallocation.');
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      >
        <SubCategoryPicker
          id={`${formId}-from`}
          name="fromSubCategoryId"
          label="Move Cap From"
          categories={categories}
          value={fromId}
          role="expense"
          onChange={setFromId}
        />
        <SubCategoryPicker
          id={`${formId}-to`}
          name="toSubCategoryId"
          label="Move Cap To"
          categories={categories}
          value={toId}
          role="expense"
          error={fromId.length > 0 && fromId === toId ? 'Choose a different sub-category.' : null}
          onChange={setToId}
        />
        <AmountInput
          id={`${formId}-amount`}
          name="amount"
          label="Cap Shift Amount"
          value={amountText}
          allowZero={false}
          placeholder="500…"
          helperText="Wallet balances are untouched; only category caps shift for this month."
          onChange={setAmountText}
        />
        <div className="space-y-1.5">
          <label
            htmlFor={`${formId}-note`}
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Note (optional)
          </label>
          <input
            id={`${formId}-note`}
            name="note"
            type="text"
            autoComplete="off"
            maxLength={200}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
            }}
            placeholder="e.g. Extra transport trips this month…"
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70"
          />
        </div>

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

export function EditReallocationDrawer({
  reallocation,
  monthLabel,
  categories,
  onClose,
}: {
  reallocation: CategoryReallocation;
  monthLabel: string;
  categories: readonly Category[];
  onClose: () => void;
}) {
  const [fromId, setFromId] = useState(reallocation.fromSubCategoryId);
  const [toId, setToId] = useState(reallocation.toSubCategoryId);
  const [amountText, setAmountText] = useState(formatPaisaForInput(reallocation.amountPaisa));
  const [note, setNote] = useState(reallocation.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = 'edit-reallocation-form';

  const includeCategoryIds = [reallocation.fromSubCategoryId, reallocation.toSubCategoryId];

  return (
    <DrawerFrame
      open
      onClose={onClose}
      title="Edit Cap Reallocation"
      description={`Scoped strictly to ${monthLabel} (${reallocation.monthKey}).`}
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
          const parsed = parseAmountInputText(amountText, { allowZero: false });
          if (parsed.error !== null || parsed.paisa === null) {
            setError(parsed.error ?? 'Enter a positive amount.');
            return;
          }
          setBusy(true);
          setError(null);
          void updateCategoryReallocation(getDefaultSyncOutbox(), getAppDb(), reallocation.id, {
            fromSubCategoryId: fromId,
            toSubCategoryId: toId,
            amountPaisa: parsed.paisa,
            note: note || null,
          })
            .then(() => {
              onClose();
            })
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'Unable to update reallocation.');
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      >
        <SubCategoryPicker
          id={`${formId}-from`}
          name="fromSubCategoryId"
          label="Move Cap From"
          categories={categories}
          includeCategoryIds={includeCategoryIds}
          value={fromId}
          role="expense"
          onChange={setFromId}
        />
        <SubCategoryPicker
          id={`${formId}-to`}
          name="toSubCategoryId"
          label="Move Cap To"
          categories={categories}
          includeCategoryIds={includeCategoryIds}
          value={toId}
          role="expense"
          error={fromId.length > 0 && fromId === toId ? 'Choose a different sub-category.' : null}
          onChange={setToId}
        />
        <AmountInput
          id={`${formId}-amount`}
          name="amount"
          label="Cap Shift Amount"
          value={amountText}
          allowZero={false}
          onChange={setAmountText}
        />
        <div className="space-y-1.5">
          <label
            htmlFor={`${formId}-note`}
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Note (optional)
          </label>
          <input
            id={`${formId}-note`}
            name="note"
            type="text"
            autoComplete="off"
            maxLength={200}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
            }}
            className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
          />
        </div>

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

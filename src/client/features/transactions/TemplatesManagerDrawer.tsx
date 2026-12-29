import { useMemo, useState } from 'react';
import { DEFAULT_NECESSITY } from '../../../shared/constants';
import type { Category, QuickTemplate, Wallet } from '../../../shared/schema';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { DrawerFrame } from '../../components/DrawerFrame';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
} from '../../components/Icons';
import { SubCategoryPicker } from '../../components/SubCategoryPicker';
import { WalletPicker } from '../../components/WalletPicker';
import { getAppDb } from '../../storage/local-state';
import { getDefaultSyncOutbox } from '../../sync/outbox';
import { MoneyAmount } from '../../components/MoneyAmount';
import { resolveDefaultExpenseWallet, type Necessity } from './transaction-service';
import {
  createQuickTemplate,
  reorderQuickTemplates,
  softDeleteQuickTemplate,
  updateQuickTemplate,
} from './template-service';
import { TagInput } from './TagInput';

interface TemplateDraft {
  id: string | null;
  title: string;
  kind: 'expense' | 'income';
  amountText: string;
  subCategoryId: string;
  walletId: string;
  necessity: Necessity;
  tags: string[];
  note: string;
}

export function TemplatesManagerDrawer({
  open,
  templates,
  wallets,
  categories,
  tagSuggestions = [],
  onClose,
}: {
  open: boolean;
  templates: readonly QuickTemplate[];
  wallets: readonly Wallet[];
  categories: readonly Category[];
  tagSuggestions?: readonly string[];
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<TemplateDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const walletById = useMemo(() => new Map(wallets.map((w) => [w.id, w])), [wallets]);
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const startCreate = () => {
    const defWallet = resolveDefaultExpenseWallet(wallets);
    const defSub = categories.find(
      (c) => c.deletedAt === null && !c.isArchived && c.parentId !== null && c.role === 'expense',
    );
    setError(null);
    setDraft({
      id: null,
      title: '',
      kind: 'expense',
      amountText: '',
      subCategoryId: defSub?.id ?? '',
      walletId: defWallet?.id ?? '',
      necessity: DEFAULT_NECESSITY,
      tags: [],
      note: '',
    });
  };

  const startEdit = (tpl: QuickTemplate) => {
    setError(null);
    setDraft({
      id: tpl.id,
      title: tpl.title,
      kind: tpl.kind,
      amountText: formatPaisaForInput(tpl.amountPaisa),
      subCategoryId: tpl.subCategoryId,
      walletId: tpl.walletId,
      necessity: tpl.necessity,
      tags: [...tpl.tags],
      note: tpl.note ?? '',
    });
  };

  const handleSave = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (draft === null) return;
    setError(null);

    if (draft.title.trim().length === 0) {
      setError('Enter a template title.');
      return;
    }
    const amt = parseAmountInputText(draft.amountText, { allowZero: false });
    if (amt.error !== null || amt.paisa === null) {
      setError(amt.error ?? 'Enter a positive amount.');
      return;
    }
    if (draft.walletId.length === 0 || draft.subCategoryId.length === 0) {
      setError('Select both a wallet and a sub-category.');
      return;
    }

    setBusy(true);
    const promise =
      draft.id === null
        ? createQuickTemplate(getDefaultSyncOutbox(), getAppDb(), {
            title: draft.title,
            kind: draft.kind,
            amountPaisa: amt.paisa,
            subCategoryId: draft.subCategoryId,
            walletId: draft.walletId,
            necessity: draft.necessity,
            tags: draft.tags,
            note: draft.note || null,
          })
        : updateQuickTemplate(getDefaultSyncOutbox(), getAppDb(), draft.id, {
            title: draft.title,
            kind: draft.kind,
            amountPaisa: amt.paisa,
            subCategoryId: draft.subCategoryId,
            walletId: draft.walletId,
            necessity: draft.necessity,
            tags: draft.tags,
            note: draft.note || null,
          });

    void promise
      .then(() => {
        setDraft(null);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to save template.');
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const handleMove = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= templates.length) return;
    const ids = templates.map((t) => t.id);
    const [moved] = ids.splice(index, 1);
    if (moved === undefined) return;
    ids.splice(target, 0, moved);
    void reorderQuickTemplates(getDefaultSyncOutbox(), getAppDb(), ids).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Unable to reorder templates.');
    });
  };

  const formId = 'template-editor-form';

  return (
    <DrawerFrame
      open={open}
      onClose={onClose}
      title="Quick Templates"
      description="Save frequent combinations for 1-tap instant logging."
      size="lg"
      footer={
        draft !== null ? (
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setDraft(null);
                setError(null);
              }}
              className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)]"
            >
              Back
            </button>
            <button
              type="submit"
              form={formId}
              disabled={busy}
              className="h-10 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {busy ? 'Saving…' : 'Save Template'}
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={startCreate}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
            >
              <PlusIcon className="h-4 w-4" />
              <span>New Template</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 text-xs font-semibold text-[var(--text-primary)]"
            >
              Done
            </button>
          </div>
        )
      }
    >
      {error !== null ? (
        <p
          role="alert"
          className="mb-3 rounded-lg border border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] px-3 py-2 text-xs text-[var(--status-rose-fg)]"
        >
          {error}
        </p>
      ) : null}

      {draft !== null ? (
        <form id={formId} onSubmit={handleSave} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="tpl-title"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Template Title
            </label>
            <input
              id="tpl-title"
              name="title"
              type="text"
              autoComplete="off"
              maxLength={100}
              value={draft.title}
              onChange={(event) => {
                setDraft((prev) => (prev ? { ...prev, title: event.target.value } : null));
              }}
              placeholder="e.g. Varsity Rickshaw…"
              className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <AmountInput
              id="tpl-amount"
              name="amount"
              label="Amount"
              value={draft.amountText}
              allowZero={false}
              onChange={(amountText) => {
                setDraft((prev) => (prev ? { ...prev, amountText } : null));
              }}
            />

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-[var(--text-secondary)]">Kind</span>
              <div
                role="radiogroup"
                aria-label="Template kind"
                className="grid grid-cols-2 gap-1.5"
              >
                {(['expense', 'income'] as const).map((kind) => {
                  const active = draft.kind === kind;
                  return (
                    <button
                      key={kind}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        const firstCat = categories.find(
                          (c) =>
                            c.deletedAt === null &&
                            !c.isArchived &&
                            c.parentId !== null &&
                            c.role === kind,
                        );
                        setDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                kind,
                                subCategoryId: firstCat?.id ?? prev.subCategoryId,
                              }
                            : null,
                        );
                      }}
                      className={`h-10 rounded-lg border text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                          : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {kind === 'expense' ? 'Expense' : 'Income'}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <WalletPicker
            id="tpl-wallet"
            name="walletId"
            label={draft.kind === 'expense' ? 'Wallet (On-Budget)' : 'Destination Wallet'}
            wallets={wallets}
            filter={draft.kind === 'expense' ? 'on_budget' : 'all'}
            value={draft.walletId}
            onChange={(walletId) => {
              setDraft((prev) => (prev ? { ...prev, walletId } : null));
            }}
          />

          <SubCategoryPicker
            id="tpl-subcategory"
            name="subCategoryId"
            label="Sub-Category"
            categories={categories}
            role={draft.kind}
            value={draft.subCategoryId}
            onChange={(subCategoryId) => {
              setDraft((prev) => (prev ? { ...prev, subCategoryId } : null));
            }}
          />

          {draft.kind === 'expense' ? (
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-[var(--text-secondary)]">
                Classification
              </span>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Necessity">
                {(['essential', 'want'] as const).map((nec) => (
                  <button
                    key={nec}
                    type="button"
                    role="radio"
                    aria-checked={draft.necessity === nec}
                    onClick={() => {
                      setDraft((prev) => (prev ? { ...prev, necessity: nec } : null));
                    }}
                    className={`h-10 rounded-lg border text-xs font-semibold ${
                      draft.necessity === nec
                        ? nec === 'essential'
                          ? 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
                          : 'border-[var(--status-amber-border)] bg-[var(--status-amber-bg)] text-[var(--status-amber-fg)]'
                        : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {nec === 'essential' ? 'Essential' : 'Want'}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label
              htmlFor="tpl-note"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Note (optional)
            </label>
            <input
              id="tpl-note"
              name="note"
              type="text"
              autoComplete="off"
              value={draft.note}
              onChange={(event) => {
                setDraft((prev) => (prev ? { ...prev, note: event.target.value } : null));
              }}
              placeholder="Defaults to template title if left blank…"
              className="h-10 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
            />
          </div>

          <TagInput
            id="tpl-tags"
            name="tags"
            tags={draft.tags}
            suggestions={tagSuggestions}
            onChange={(tags) => {
              setDraft((prev) => (prev ? { ...prev, tags } : null));
            }}
          />
        </form>
      ) : templates.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] p-6 text-center">
          <p className="text-sm font-medium text-[var(--text-primary)]">No templates yet</p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Create one like “Varsity Rickshaw — ৳30 — Transport — মানিব্যাগ — Essential”.
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {templates.map((tpl, idx) => (
            <li
              key={tpl.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3.5 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                  {tpl.title}
                </p>
                <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                  <MoneyAmount paisa={tpl.amountPaisa} className="font-semibold" /> ·{' '}
                  {catById.get(tpl.subCategoryId)?.name ?? 'Category'} ·{' '}
                  {walletById.get(tpl.walletId)?.name ?? 'Wallet'}
                  {tpl.kind === 'expense'
                    ? ` · ${tpl.necessity === 'want' ? 'Want' : 'Essential'}`
                    : ' · Income'}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => {
                    handleMove(idx, -1);
                  }}
                  aria-label={`Move ${tpl.title} up`}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-hover)] disabled:opacity-30"
                >
                  <ArrowUpIcon className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === templates.length - 1}
                  onClick={() => {
                    handleMove(idx, 1);
                  }}
                  aria-label={`Move ${tpl.title} down`}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-hover)] disabled:opacity-30"
                >
                  <ArrowDownIcon className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    startEdit(tpl);
                  }}
                  aria-label={`Edit ${tpl.title}`}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                >
                  <PencilIcon className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void softDeleteQuickTemplate(getDefaultSyncOutbox(), tpl.id).catch(
                      (err: unknown) => {
                        setError(err instanceof Error ? err.message : 'Unable to delete template.');
                      },
                    );
                  }}
                  aria-label={`Delete ${tpl.title}`}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--status-rose-bg)] hover:text-[var(--status-rose-fg)]"
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </DrawerFrame>
  );
}

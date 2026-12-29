import { useMemo } from 'react';
import { addPaisa, type Paisa } from '../../../shared/money';
import type { Category } from '../../../shared/schema';
import { AmountInput } from '../../components/AmountInput';
import { formatPaisaForInput, parseAmountInputText } from '../../components/amount-utils';
import { PlusIcon, TrashIcon } from '../../components/Icons';
import { MoneyAmount } from '../../components/MoneyAmount';
import { SubCategoryPicker } from '../../components/SubCategoryPicker';
import { TagInput } from './TagInput';
import type { Necessity } from './transaction-service';

export interface SplitDraftLine {
  key: string;
  id?: string;
  subCategoryId: string;
  amountText: string;
  necessity: Necessity;
  tags: string[];
  note: string;
}

export interface SplitEditorProps {
  idPrefix: string;
  totalPaisa: Paisa | null;
  lines: readonly SplitDraftLine[];
  categories: readonly Category[];
  role: 'expense' | 'income';
  tagSuggestions?: readonly string[];
  includeCategoryIds?: readonly string[];
  disabled?: boolean;
  onChangeLines: (nextLines: SplitDraftLine[]) => void;
  onCollapseToSingle: (remainingLine: SplitDraftLine) => void;
}

export function SplitEditor({
  idPrefix,
  totalPaisa,
  lines,
  categories,
  role,
  tagSuggestions = [],
  includeCategoryIds,
  disabled = false,
  onChangeLines,
  onCollapseToSingle,
}: SplitEditorProps) {
  const { allocatedPaisa, remainingPaisa, hasLineErrors } = useMemo(() => {
    let allocated = 0;
    let invalid = false;
    for (const line of lines) {
      if (line.amountText.trim().length === 0) {
        invalid = true;
        continue;
      }
      const parsed = parseAmountInputText(line.amountText, { allowZero: false });
      if (parsed.error !== null || parsed.paisa === null) {
        invalid = true;
      } else {
        allocated = addPaisa(allocated, parsed.paisa);
      }
    }
    const rem = totalPaisa !== null ? totalPaisa - allocated : 0;
    return { allocatedPaisa: allocated, remainingPaisa: rem, hasLineErrors: invalid };
  }, [lines, totalPaisa]);

  const updateLine = (key: string, patch: Partial<SplitDraftLine>) => {
    onChangeLines(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  };

  const addLine = () => {
    const firstSub = categories.find(
      (c) => c.deletedAt === null && !c.isArchived && c.parentId !== null && c.role === role,
    );
    const fillAmount = remainingPaisa > 0 ? formatPaisaForInput(remainingPaisa) : '';
    onChangeLines([
      ...lines,
      {
        key: crypto.randomUUID(),
        subCategoryId: firstSub?.id ?? '',
        amountText: fillAmount,
        necessity: 'essential',
        tags: [],
        note: '',
      },
    ]);
  };

  const removeLine = (key: string) => {
    const next = lines.filter((line) => line.key !== key);
    if (next.length === 1 && next[0] !== undefined) {
      onCollapseToSingle(next[0]);
      return;
    }
    onChangeLines(next);
  };

  const isBalanced =
    totalPaisa !== null && totalPaisa > 0 && remainingPaisa === 0 && !hasLineErrors;

  return (
    <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5">
      {/* Live Remaining Balance Bar */}
      <div
        aria-live="polite"
        className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
          isBalanced
            ? 'border-[var(--status-emerald-border)] bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
            : 'border-[var(--status-rose-border)] bg-[var(--status-rose-bg)] text-[var(--status-rose-fg)]'
        }`}
      >
        <span>
          Allocated: <MoneyAmount paisa={allocatedPaisa} className="font-semibold" />
        </span>
        <span>
          Remaining:{' '}
          {totalPaisa !== null ? (
            <MoneyAmount paisa={remainingPaisa} className="font-semibold" />
          ) : (
            <span className="font-semibold">—</span>
          )}
        </span>
      </div>

      <div className="space-y-3">
        {lines.map((line, index) => (
          <div
            key={line.key}
            className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                Line {String(index + 1)}
              </span>
              <div className="flex items-center gap-1.5">
                {remainingPaisa > 0 ? (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      const currentParsed = parseAmountInputText(line.amountText, {
                        allowEmpty: true,
                        allowZero: true,
                      });
                      const base = currentParsed.paisa ?? 0;
                      updateLine(line.key, {
                        amountText: formatPaisaForInput(addPaisa(base, remainingPaisa)),
                      });
                    }}
                    className="h-7 rounded-md border border-[var(--border-strong)] bg-[var(--surface-panel)] px-2 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
                  >
                    Fill remaining
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    removeLine(line.key);
                  }}
                  aria-label={
                    lines.length === 2
                      ? `Remove line ${String(index + 1)} and collapse to single transaction`
                      : `Remove split line ${String(index + 1)}`
                  }
                  className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--status-rose-bg)] hover:text-[var(--status-rose-fg)] disabled:opacity-50"
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <SubCategoryPicker
                id={`${idPrefix}-sub-${line.key}`}
                name={`splitSubCategory-${String(index)}`}
                label="Sub-Category"
                categories={categories}
                value={line.subCategoryId}
                role={role}
                disabled={disabled}
                {...(includeCategoryIds !== undefined ? { includeCategoryIds } : {})}
                onChange={(subCategoryId) => {
                  updateLine(line.key, { subCategoryId });
                }}
              />
              <AmountInput
                id={`${idPrefix}-amt-${line.key}`}
                name={`splitAmount-${String(index)}`}
                label="Line Amount"
                value={line.amountText}
                allowZero={false}
                disabled={disabled}
                placeholder="500 or 200+300…"
                onChange={(amountText) => {
                  updateLine(line.key, { amountText });
                }}
              />
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[auto_1fr] sm:items-end">
              {role === 'expense' ? (
                <div className="space-y-1">
                  <span className="block text-xs font-medium text-[var(--text-secondary)]">
                    Type
                  </span>
                  <div
                    role="radiogroup"
                    aria-label={`Line ${String(index + 1)} necessity`}
                    className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-0.5"
                  >
                    {(['essential', 'want'] as const).map((choice) => {
                      const active = line.necessity === choice;
                      return (
                        <button
                          key={choice}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={disabled}
                          onClick={() => {
                            updateLine(line.key, { necessity: choice });
                          }}
                          className={`h-8 rounded-md px-3 text-xs font-semibold transition-colors ${
                            active
                              ? choice === 'essential'
                                ? 'bg-[var(--status-emerald-bg)] text-[var(--status-emerald-fg)]'
                                : 'bg-[var(--status-amber-bg)] text-[var(--status-amber-fg)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {choice === 'essential' ? 'Essential' : 'Want'}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="space-y-1">
                <label
                  htmlFor={`${idPrefix}-note-${line.key}`}
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Line Note (optional)
                </label>
                <input
                  id={`${idPrefix}-note-${line.key}`}
                  name={`splitNote-${String(index)}`}
                  type="text"
                  autoComplete="off"
                  maxLength={200}
                  disabled={disabled}
                  value={line.note}
                  onChange={(event) => {
                    updateLine(line.key, { note: event.target.value });
                  }}
                  placeholder="e.g. Vegetables…"
                  className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70"
                />
              </div>
            </div>

            <TagInput
              id={`${idPrefix}-tags-${line.key}`}
              name={`splitTags-${String(index)}`}
              label="Line Tags (optional)"
              tags={line.tags}
              suggestions={tagSuggestions}
              disabled={disabled}
              compact
              onChange={(tags) => {
                updateLine(line.key, { tags });
              }}
            />
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={addLine}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
        >
          <PlusIcon className="h-3.5 w-3.5" />
          <span>Add Split Line</span>
        </button>

        {lines.length > 0 && lines[0] !== undefined ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              const first = lines[0];
              if (first !== undefined) {
                onCollapseToSingle(first);
              }
            }}
            className="text-xs font-medium text-[var(--text-muted)] underline-offset-2 transition-colors hover:text-[var(--text-primary)] hover:underline disabled:opacity-50"
          >
            Collapse to single
          </button>
        ) : null}
      </div>
    </div>
  );
}

import { useId, useMemo, useState } from 'react';
import { normalizeTags } from '../../../shared/schema';
import { TagIcon, XIcon } from '../../components/Icons';

export interface TagInputProps {
  id: string;
  name: string;
  label?: string;
  tags: readonly string[];
  onChange: (nextTags: string[]) => void;
  suggestions?: readonly string[];
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
}

/**
 * Reusable `#tags` chip input with lowercase normalization and offline autocomplete.
 */
export function TagInput({
  id,
  name,
  label = 'Tags (optional)',
  tags,
  onChange,
  suggestions = [],
  placeholder = 'Add #tag…',
  disabled = false,
  compact = false,
}: TagInputProps) {
  const [draft, setDraft] = useState('');
  const listId = useId();

  const availableSuggestions = useMemo(() => {
    const selected = new Set(tags);
    const term = draft.trim().replace(/^#+/, '').toLowerCase();
    return suggestions
      .filter((tag) => !selected.has(tag) && (term.length === 0 || tag.includes(term)))
      .slice(0, 8);
  }, [draft, suggestions, tags]);

  const commitDraft = (raw: string) => {
    const pieces = raw.split(/[,\s]+/).filter((part) => part.trim().length > 0);
    if (pieces.length === 0) {
      return;
    }
    const merged = normalizeTags([...tags, ...pieces]);
    onChange(merged);
    setDraft('');
  };

  const removeTag = (target: string) => {
    onChange(tags.filter((tag) => tag !== target));
  };

  return (
    <div className={compact ? 'space-y-1' : 'space-y-1.5'}>
      <label htmlFor={id} className="block text-xs font-medium text-[var(--text-secondary)]">
        {label}
      </label>

      <div
        className={`flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 transition-colors focus-within:border-[var(--accent)] focus-within:ring-1 focus-within:ring-[var(--focus-ring)] ${
          compact ? 'min-h-[36px]' : 'min-h-[40px]'
        } ${disabled ? 'opacity-50' : 'hover:border-[var(--text-muted)]'}`}
      >
        <TagIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        {tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex max-w-full items-center gap-1 rounded-md bg-[var(--surface-panel)] px-2 py-0.5 text-xs font-medium text-[var(--text-primary)]"
          >
            <span className="truncate">#{tag}</span>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                removeTag(tag);
              }}
              aria-label={`Remove tag ${tag}`}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <XIcon className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          id={id}
          name={name}
          type="text"
          list={availableSuggestions.length > 0 ? listId : undefined}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={draft}
          onChange={(event) => {
            const val = event.target.value;
            if (val.endsWith(',')) {
              commitDraft(val);
            } else {
              setDraft(val);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ',') {
              if (draft.trim().length > 0) {
                event.preventDefault();
                commitDraft(draft);
              }
            } else if (event.key === 'Backspace' && draft.length === 0 && tags.length > 0) {
              const last = tags[tags.length - 1];
              if (last !== undefined) {
                removeTag(last);
              }
            }
          }}
          onBlur={() => {
            if (draft.trim().length > 0) {
              commitDraft(draft);
            }
          }}
          placeholder={tags.length === 0 ? placeholder : 'Add…'}
          className="min-w-[84px] flex-1 bg-transparent text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]/70"
        />
      </div>

      {availableSuggestions.length > 0 ? (
        <datalist id={listId}>
          {availableSuggestions.map((tag) => (
            <option key={tag} value={`#${tag}`} />
          ))}
        </datalist>
      ) : null}
    </div>
  );
}

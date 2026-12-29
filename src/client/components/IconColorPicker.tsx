import { useId } from 'react';
import { ENTITY_COLOR_OPTIONS, ENTITY_ICON_OPTIONS } from './entity-icon-options';
import { EntityGlyph } from './EntityIcons';

export interface IconColorPickerProps {
  icon: string;
  color: string;
  onIconChange: (next: string) => void;
  onColorChange: (next: string) => void;
}

export function IconColorPicker({
  icon,
  color,
  onIconChange,
  onColorChange,
}: IconColorPickerProps) {
  const customInputId = useId();
  const isCustomIcon = !ENTITY_ICON_OPTIONS.some((opt) => opt.id === icon);

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[var(--text-secondary)]">Icon</span>
          <div className="flex items-center gap-1.5">
            <label htmlFor={customInputId} className="text-[11px] text-[var(--text-muted)]">
              Custom emoji
            </label>
            <input
              id={customInputId}
              name="customIcon"
              type="text"
              autoComplete="off"
              maxLength={4}
              value={isCustomIcon ? icon : ''}
              onChange={(event) => {
                const val = event.target.value.trim();
                if (val.length > 0) {
                  onIconChange(val);
                } else {
                  onIconChange('circle');
                }
              }}
              placeholder="e.g. 🍔…"
              className="h-7 w-20 rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 text-center text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70"
            />
          </div>
        </div>

        <div
          role="radiogroup"
          aria-label="Choose icon"
          className="grid grid-cols-6 gap-1.5 sm:grid-cols-8"
        >
          {ENTITY_ICON_OPTIONS.map((opt) => {
            const selected = icon === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={opt.label}
                title={opt.label}
                onClick={() => {
                  onIconChange(opt.id);
                }}
                className={`flex h-9 items-center justify-center rounded-lg border transition-colors ${
                  selected
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <EntityGlyph icon={opt.id} className="h-4 w-4" />
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <span className="block text-xs font-medium text-[var(--text-secondary)]">Color</span>
        <div role="radiogroup" aria-label="Choose color" className="flex flex-wrap gap-2">
          {ENTITY_COLOR_OPTIONS.map((swatch) => {
            const selected = color.toLowerCase() === swatch.hex.toLowerCase();
            return (
              <button
                key={swatch.hex}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={swatch.label}
                title={swatch.label}
                onClick={() => {
                  onColorChange(swatch.hex);
                }}
                className={`flex h-8 w-8 items-center justify-center rounded-full border-2 transition-transform hover:scale-105 ${
                  selected ? 'border-[var(--text-primary)]' : 'border-transparent'
                }`}
              >
                <span
                  className="h-6 w-6 rounded-full"
                  style={{ backgroundColor: swatch.hex }}
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

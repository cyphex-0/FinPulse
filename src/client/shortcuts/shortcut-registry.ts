export type ShortcutKey = 'n' | 'i' | 't' | '/' | 'p' | 'Escape';

export interface ShortcutOptions {
  /** Defaults strictly to `false` so shortcuts never fire while typing in form fields. */
  allowInEditable?: boolean;
}

export interface EditableTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

export interface KeyboardEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  defaultPrevented?: boolean;
  target: EditableTargetLike | null;
  preventDefault?: () => void;
}

export type ShortcutHandler = (event: KeyboardEventLike) => void;

interface ShortcutEntry {
  handler: ShortcutHandler;
  allowInEditable: boolean;
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const EDITABLE_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"]';

export function normalizeShortcutKey(rawKey: string): ShortcutKey | null {
  if (rawKey === 'Escape') {
    return 'Escape';
  }
  if (rawKey === '/') {
    return '/';
  }
  const lower = rawKey.toLowerCase();
  if (lower === 'n' || lower === 'i' || lower === 't' || lower === 'p') {
    return lower;
  }
  return null;
}

export function isEditableEventTarget(target: EditableTargetLike | null): boolean {
  if (target === null) {
    return false;
  }
  if (target.isContentEditable === true) {
    return true;
  }
  const tag = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
  if (EDITABLE_TAGS.has(tag)) {
    return true;
  }
  if (typeof target.getAttribute === 'function') {
    const contentEditable = target.getAttribute('contenteditable');
    if (
      contentEditable === '' ||
      contentEditable === 'true' ||
      contentEditable === 'plaintext-only'
    ) {
      return true;
    }
    if (target.getAttribute('role') === 'textbox') {
      return true;
    }
  }
  if (typeof target.closest === 'function') {
    return target.closest(EDITABLE_SELECTOR) !== null;
  }
  return false;
}

export interface ShortcutRegistry {
  register: (key: ShortcutKey, handler: ShortcutHandler, options?: ShortcutOptions) => () => void;
  dispatch: (event: KeyboardEventLike) => boolean;
  listenerCount: (key?: ShortcutKey) => number;
}

export function createShortcutRegistry(): ShortcutRegistry {
  const entriesByKey = new Map<ShortcutKey, Set<ShortcutEntry>>();

  return {
    register: (key, handler, options) => {
      const entry: ShortcutEntry = {
        handler,
        allowInEditable: options?.allowInEditable ?? false,
      };
      let bucket = entriesByKey.get(key);
      if (!bucket) {
        bucket = new Set<ShortcutEntry>();
        entriesByKey.set(key, bucket);
      }
      bucket.add(entry);

      return () => {
        const current = entriesByKey.get(key);
        if (!current) {
          return;
        }
        current.delete(entry);
        if (current.size === 0) {
          entriesByKey.delete(key);
        }
      };
    },

    dispatch: (event) => {
      if (event.defaultPrevented === true) {
        return false;
      }
      // Never hijack browser/system shortcuts (Ctrl+P, Cmd+T, Alt+N, etc.).
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return false;
      }
      const key = normalizeShortcutKey(event.key);
      if (key === null) {
        return false;
      }
      const bucket = entriesByKey.get(key);
      if (!bucket || bucket.size === 0) {
        return false;
      }

      const isEditable = isEditableEventTarget(event.target);
      let handled = false;
      for (const entry of bucket) {
        if (isEditable && !entry.allowInEditable) {
          continue;
        }
        if (!handled) {
          event.preventDefault?.();
          handled = true;
        }
        entry.handler(event);
      }
      return handled;
    },

    listenerCount: (key) => {
      if (key !== undefined) {
        return entriesByKey.get(key)?.size ?? 0;
      }
      let total = 0;
      for (const bucket of entriesByKey.values()) {
        total += bucket.size;
      }
      return total;
    },
  };
}

import { describe, expect, it, vi } from 'vitest';
import {
  createShortcutRegistry,
  isEditableEventTarget,
  type EditableTargetLike,
} from '../../src/client/shortcuts/shortcut-registry.ts';

describe('Desktop keyboard shortcut registry', () => {
  it('fires registered handlers for N, I, T, /, P, Esc outside inputs and prevents default', () => {
    const registry = createShortcutRegistry();
    const calls: string[] = [];

    registry.register('n', () => calls.push('n'));
    registry.register('i', () => calls.push('i'));
    registry.register('t', () => calls.push('t'));
    registry.register('/', () => calls.push('/'));
    registry.register('p', () => calls.push('p'));
    registry.register('Escape', () => calls.push('Escape'));

    const keys = ['N', 'i', 'T', '/', 'P', 'Escape'];
    for (const key of keys) {
      const preventDefault = vi.fn();
      const handled = registry.dispatch({
        key,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        target: { tagName: 'BODY' },
        preventDefault,
      });
      expect(handled).toBe(true);
      expect(preventDefault).toHaveBeenCalledTimes(1);
    }

    expect(calls).toEqual(['n', 'i', 't', '/', 'p', 'Escape']);
  });

  it('strictly ignores keystrokes inside inputs, textareas, selects, contenteditable, and textbox roles', () => {
    const registry = createShortcutRegistry();
    const handler = vi.fn();
    registry.register('p', handler);
    registry.register('n', handler);
    registry.register('/', handler);
    registry.register('Escape', handler);

    const editableTargets: EditableTargetLike[] = [
      { tagName: 'INPUT' },
      { tagName: 'textarea' },
      { tagName: 'SELECT' },
      { tagName: 'DIV', isContentEditable: true },
      { tagName: 'DIV', getAttribute: (name) => (name === 'contenteditable' ? 'true' : null) },
      { tagName: 'DIV', getAttribute: (name) => (name === 'contenteditable' ? '' : null) },
      { tagName: 'DIV', getAttribute: (name) => (name === 'role' ? 'textbox' : null) },
      { tagName: 'SPAN', closest: () => ({ tagName: 'DIV' }) },
    ];

    for (const target of editableTargets) {
      expect(isEditableEventTarget(target)).toBe(true);
      const preventDefault = vi.fn();
      const handled = registry.dispatch({
        key: 'p',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        target,
        preventDefault,
      });
      expect(handled).toBe(false);
      expect(preventDefault).not.toHaveBeenCalled();
    }

    expect(handler).not.toHaveBeenCalled();
  });

  it('ignores shortcuts when Ctrl, Meta, or Alt modifiers are held', () => {
    const registry = createShortcutRegistry();
    const handler = vi.fn();
    registry.register('p', handler);

    for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      const handled = registry.dispatch({
        key: 'p',
        ctrlKey: mod.ctrlKey ?? false,
        metaKey: mod.metaKey ?? false,
        altKey: mod.altKey ?? false,
        target: { tagName: 'DIV' },
      });
      expect(handled).toBe(false);
    }

    expect(handler).not.toHaveBeenCalled();
  });

  it('deduplicates registration lifecycle and supports explicit allowInEditable opt-in', () => {
    const registry = createShortcutRegistry();
    const escHandler = vi.fn();
    const unregister = registry.register('Escape', escHandler, { allowInEditable: true });
    expect(registry.listenerCount()).toBe(1);

    registry.dispatch({
      key: 'Escape',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      target: { tagName: 'INPUT' },
    });
    expect(escHandler).toHaveBeenCalledTimes(1);

    unregister();
    expect(registry.listenerCount()).toBe(0);
    registry.dispatch({
      key: 'Escape',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      target: { tagName: 'BODY' },
    });
    expect(escHandler).toHaveBeenCalledTimes(1);
  });
});

// Lightweight LIFO stack so pressing Esc dismisses strictly the topmost overlay
// and global shortcuts like `T` stay quiet while a modal/wizard is active.
const openOverlayStack: string[] = [];

export function pushOverlay(id: string): void {
  if (!openOverlayStack.includes(id)) {
    openOverlayStack.push(id);
  }
}

export function popOverlay(id: string): void {
  const idx = openOverlayStack.indexOf(id);
  if (idx >= 0) {
    openOverlayStack.splice(idx, 1);
  }
}

export function isTopOverlay(id: string): boolean {
  return openOverlayStack.length > 0 && openOverlayStack[openOverlayStack.length - 1] === id;
}

export function hasOpenOverlay(): boolean {
  return openOverlayStack.length > 0;
}

import { cycleTab, tabStops } from './cycleTab.ts';

export const dialogSelector = '.dialog-wrap, .report-wrap, .consent-wrap';

/** The stop strip remains exposed above workspace dialogs. Never intercept its controls. */
export function containFocus(root: HTMLElement, top: () => boolean): () => void {
  const doc = root.ownerDocument;
  let last: HTMLElement | null = null;
  const restore = (): void => {
    if (last && root.contains(last) && last.getClientRects().length && !last.matches(':disabled')) last.focus();
    else tabStops(root)[0]?.focus();
  };
  const outside = (target: EventTarget | null): boolean =>
    target instanceof Element && !root.contains(target) &&
    !target.closest(root.classList?.contains('pendant-wrap')
      ? '[data-region="stop-controls"], [data-output-off]'
      : '[data-region="machine-strip"]') &&
    !(target.closest('.gate, .wizard') && !root.closest('.gate, .wizard')) && top();
  const focus = (event: FocusEvent): void => {
    if (event.target instanceof HTMLElement && root.contains(event.target)) last = event.target;
    else if (outside(event.target)) restore();
  };
  const guard = (event: MouseEvent): void => {
    if (!outside(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const enter = (): void => {
    if (!root.isConnected || !top()) return;
    const current = doc.activeElement;
    if (current instanceof HTMLElement && root.contains(current)) last = current;
    else restore();
  };
  queueMicrotask(enter);
  // The shell keeps the empty machine-message wrapper mounted between messages.
  const observer = root.classList?.contains('banner-modal') ? new MutationObserver(enter) : null;
  observer?.observe(root, { childList: true, subtree: true });
  root.addEventListener('keydown', cycleTab);
  doc.addEventListener('focusin', focus, true);
  doc.addEventListener('click', guard, true);
  doc.addEventListener('pointerdown', guard, true);
  return () => {
    observer?.disconnect();
    root.removeEventListener('keydown', cycleTab);
    doc.removeEventListener('focusin', focus, true);
    doc.removeEventListener('click', guard, true);
    doc.removeEventListener('pointerdown', guard, true);
  };
}

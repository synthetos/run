/** Callback refs shared by the dialogs. No hooks, so a dialog can be built by a plain function. */
const STRIP = '[data-region="machine-strip"]';
const tracked = new Set<HTMLElement>();
let unwatch: (() => void) | null = null;

/** Focuses an element once, when it mounts (a stable callback ref, so later renders never steal the focus back). */
export function focusOnMount(el: HTMLElement | null): void {
  if (el === null || el.dataset['focused'] === '1') return;
  el.dataset['focused'] = '1';
  el.focus();
}

function place(el: HTMLElement): void {
  const bottom = el.ownerDocument.querySelector(STRIP)?.getBoundingClientRect().bottom;
  if (bottom !== undefined) el.style.setProperty('--strip-bottom', `${Math.round(bottom)}px`);
}

function refresh(): void {
  for (const el of tracked) {
    if (el.isConnected) place(el);
    else tracked.delete(el);
  }
  if (tracked.size === 0) {
    unwatch?.();
    unwatch = null;
  }
}

/** The strip's height changes with its state (readouts row, hold, narrow wrap); W1 wraps with the viewport width. */
function watch(doc: Document): () => void {
  const strip = doc.querySelector(STRIP);
  const observer = strip === null || typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refresh);
  if (strip !== null) observer?.observe(strip);
  doc.defaultView?.addEventListener('resize', refresh);
  return () => {
    observer?.disconnect();
    doc.defaultView?.removeEventListener('resize', refresh);
  };
}

/**
 * Starts a fixed overlay at the machine strip's bottom edge and follows that edge while it is mounted, so W1, the
 * strip and Pause and Stop job stay uncovered (SAFETY §4.1 UI rules). null (a ref on unmount) drops the overlays
 * that left the page, after the commit.
 */
export function belowStrip(el: HTMLElement | null): void {
  if (el === null) {
    queueMicrotask(refresh);
    return;
  }
  place(el);
  tracked.add(el);
  unwatch ??= watch(el.ownerDocument);
}

/**
 * W1 stays on screen while the wizard is up (OD-9: the one warning always visible; review 2026-11-18). The wizard's
 * scrim, its full-screen frame below 1024 px, the catalog page and the dialogs it hosts all start below the safety
 * bar: this measures where the bar ends and sets `--wizard-top` on the wizard's root (wizard.css reads it), and
 * follows the bar when it wraps or resizes. With live stop controls, leave the machine strip clear too.
 */
let observer: ResizeObserver | null = null;

export function trackSafetyBar(root: HTMLElement | null): void {
  trackOffset(root, false);
}

export function trackMachineStrip(root: HTMLElement | null): void {
  trackOffset(root, true);
}

/** Measure on mount and observe every row that can shift the bottom edge. */
function trackOffset(root: HTMLElement | null, stopsOnly: boolean): void {
  observer?.disconnect();
  observer = null;
  if (root === null || typeof document === 'undefined') return;
  const bar = document.querySelector<HTMLElement>('[data-region="safety-bar"]');
  if (bar === null) return;
  const strip = stopsOnly ? document.querySelector<HTMLElement>('[data-region="machine-strip"]') : null;
  const top = stopsOnly ? document.querySelector<HTMLElement>('.app > .topbar') : null;
  const edge = strip ?? bar;
  const measure = (): void => root.style.setProperty('--wizard-top', `${Math.max(0, Math.ceil(edge.getBoundingClientRect().bottom))}px`);
  measure();
  if (typeof ResizeObserver === 'undefined') return;
  observer = new ResizeObserver(measure);
  observer.observe(bar);
  if (top) observer.observe(top);
  if (strip) observer.observe(strip);
}

/**
 * W1 stays on screen while the wizard is up (OD-9: the one warning always visible; review 2026-11-18). The wizard's
 * scrim, its full-screen frame below 1024 px, the catalog page and the dialogs it hosts all start below the safety
 * bar: this measures where the bar ends and sets `--wizard-top` on the wizard's root (wizard.css reads it), and
 * follows the bar when it wraps or resizes. With live stop controls, leave the machine strip clear too.
 */
let messages: MutationObserver | null = null;
let observer: ResizeObserver | null = null;

export function trackSafetyBar(root: HTMLElement | null): void {
  trackOffset(root, false);
}

export function trackMachineStrip(root: HTMLElement | null): void {
  trackOffset(root, true);
}

/** Measure on mount and observe every row that can shift the bottom edge. */
function trackOffset(root: HTMLElement | null, stopsOnly: boolean): void {
  messages?.disconnect();
  messages = null;
  observer?.disconnect();
  observer = null;
  if (root === null || typeof document === 'undefined') return;
  const bar = document.querySelector<HTMLElement>('[data-region="safety-bar"]');
  if (bar === null) return;
  const strip = stopsOnly ? document.querySelector<HTMLElement>('[data-region="machine-strip"]') : null;
  const top = stopsOnly ? document.querySelector<HTMLElement>('.app > .topbar') : null;
  const notices = () => strip ? Array.from(strip.querySelectorAll('.stop-outcome, .strip-disconnect-refused')) : [];
  let lines = notices();
  const measure = (): void => {
    const warning = Math.max(0, Math.round(bar.getBoundingClientRect().bottom));
    const frame = strip ? Math.ceil(Math.max(strip.getBoundingClientRect().bottom,
      ...lines.map(line => line.getBoundingClientRect().bottom))) : warning;
    root.style.setProperty('--wizard-scrim-top', `${warning}px`);
    root.style.setProperty('--wizard-top', `${Math.max(warning, frame)}px`);
  };
  measure();
  if (typeof ResizeObserver === 'undefined') return;
  observer = new ResizeObserver(measure);
  observer.observe(bar);
  if (top) observer.observe(top);
  if (!strip) return;
  observer.observe(strip);
  // Absolute messages do not resize the strip. Follow their own size and lifetime.
  const sizes = observer;
  for (const line of lines) sizes.observe(line);
  messages = new MutationObserver(() => {
    const next = notices();
    if (next.length === lines.length && next.every((line, i) => line === lines[i])) return;
    for (const line of lines) sizes.unobserve(line);
    lines = next;
    for (const line of lines) sizes.observe(line);
    measure();
  });
  messages.observe(strip, { childList: true, subtree: true });
}

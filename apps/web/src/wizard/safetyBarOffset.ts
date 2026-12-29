/** Keep live stop controls and their notices clear of the setup and sign-in dialogs. */
let messages: MutationObserver | null = null;
let observer: ResizeObserver | null = null;

export function clearStripOffset(root: HTMLElement | null): void {
  messages?.disconnect();
  messages = null;
  observer?.disconnect();
  observer = null;
  root?.style.setProperty('--wizard-top', '0px');
}

export function trackMachineStrip(root: HTMLElement | null): void {
  clearStripOffset(root);
  if (root === null || typeof document === 'undefined') return;
  const strip = document.querySelector<HTMLElement>('[data-region="machine-strip"]');
  if (!strip) return;
  const top = document.querySelector<HTMLElement>('.app > .topbar');
  const container = strip.parentElement ?? strip;
  const notices = () => Array.from(container.querySelectorAll(':scope > .stop-outcome, :scope > .strip-disconnect-refused'));
  let lines = notices();
  const measure = (): void => {
    const frame = Math.ceil(Math.max(0, strip.getBoundingClientRect().bottom,
      ...lines.map(line => line.getBoundingClientRect().bottom)));
    root.style.setProperty('--wizard-top', `${frame}px`);
  };
  measure();
  if (typeof ResizeObserver === 'undefined') return;
  observer = new ResizeObserver(measure);
  if (top) observer.observe(top);
  observer.observe(strip);
  // Receipts are siblings of the strip. Follow their own size and lifetime.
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
  messages.observe(container, { childList: true });
}

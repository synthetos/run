interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

// Keep the browser gesture on the button click. Each offer is single-use.
export function offerInstall(events: { addEventListener(type: string, listener: EventListener): void }, mode: EventTarget & { readonly matches: boolean }, button: EventTarget, row: Pick<HTMLElement, 'hidden'>): void {
  let pending: InstallPrompt | null = null;
  const clear = () => {
    pending = null;
    row.hidden = true;
  };
  events.addEventListener('beforeinstallprompt', event => {
    if (mode.matches || !('prompt' in event) || typeof event.prompt !== 'function') return;
    event.preventDefault();
    pending = event as InstallPrompt;
    row.hidden = false;
  });
  button.addEventListener('click', () => {
    const prompt = pending;
    clear();
    if (prompt && !mode.matches) void prompt.prompt().catch(() => {});
  });
  events.addEventListener('appinstalled', clear);
  mode.addEventListener('change', clear);
}

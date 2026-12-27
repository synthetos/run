import { afterEach, describe, expect, it, vi } from 'vitest';
import { h } from 'preact';
import { signal } from '@preact/signals';
import { renderToString } from 'preact-render-to-string';
import { EMPTY_SETUP_RECORD } from '@synthetos/library';
import { trackSafetyBar, trackMachineStrip } from '../src/wizard/safetyBarOffset.ts';
import { AppShell } from '../src/workspace/AppShell.ts';
import { accountState, CHECKING } from '../src/live/account.ts';
import { setupView } from '../src/workspace/cloud/setupSync.ts';

const build = { version: '1.2.3', sha: '0123456789abcdef0123456789abcdef01234567' };
const split = (html: string): { app: string; after: string } => {
  const end = html.lastIndexOf('</footer></div>') + '</footer></div>'.length;
  return { app: html.slice(0, end), after: html.slice(end) };
};
const signedIn = (): void => {
  vi.stubGlobal('location', { origin: 'https://run.synthetos.com', pathname: '/' });
  accountState.value = { status: 'signed-in', signIn: true, display: '@owner', message: null };
};

describe('AppShell with the setup wizard', () => {
  afterEach(() => { accountState.value = CHECKING; setupView.value = { record: null, machines: 0, refreshed: false, account: false }; vi.unstubAllGlobals(); });
  it('a signed-in account with no machine gets the inert app and the wizard beside it, never the gate', () => {
    signedIn();
    setupView.value = { record: null, machines: 0, refreshed: true, account: true };
    const { app, after } = split(renderToString(h(AppShell, { build })));
    expect(app).toMatch(/^<div class="app" data-shell="workspace"[^>]* inert/);
    expect(after).toContain('data-wizard-step="1"');
    expect(after).toContain('role="dialog"');
    expect(after).not.toContain('data-gate');
  });
  it('keeps stops available for another tab while the local connection area and workspace stay locked', () => {
    signedIn();
    setupView.value = { record: null, machines: 0, refreshed: true, account: true };
    const stop = signal({ available: true, prominent: true, band: null, outcome: null });
    const { app, after } = split(renderToString(h(AppShell, { build, stop, onPause: vi.fn(), onStopJob: vi.fn() })));
    expect(app).not.toMatch(/^<div class="app"[^>]* inert/);
    expect(app).toMatch(/<header class="topbar" inert/);
    expect(app).toMatch(/<div class="body" inert/);
    expect(app).toMatch(/data-region="strip-connection" inert/);
    expect(app).not.toMatch(/data-region="(?:machine-strip|stop-controls)"[^>]* inert/);
    expect(app).not.toMatch(/<div class="state-meta" inert/);
    expect(app).toMatch(/class="sr-only" data-safety="W7">NOT CONNECTED/);
    expect(app.match(/data-machine-control="stop"/g)).toHaveLength(2);
    expect(after).toContain('aria-modal="false"');
  });
  it('with one machine record the shell is plain', () => {
    signedIn();
    setupView.value = { record: null, machines: 1, refreshed: true, account: true };
    const html = renderToString(h(AppShell, { build }));
    expect(html).not.toContain(' inert');
    expect(html).not.toContain('data-wizard-step');
  });
  it('a dismissed record keeps the shell plain; before the first read nothing opens', () => {
    signedIn();
    setupView.value = { record: { ...EMPTY_SETUP_RECORD, dismissed: true }, machines: 0, refreshed: true, account: true };
    expect(renderToString(h(AppShell, { build }))).not.toContain('data-wizard-step');
    setupView.value = { record: null, machines: 0, refreshed: false, account: true };
    expect(renderToString(h(AppShell, { build }))).not.toContain('data-wizard-step');
  });
  it('resumes on the record step', () => {
    signedIn();
    setupView.value = { record: { ...EMPTY_SETUP_RECORD, step: 4, done: [1, 2, 3] }, machines: 0, refreshed: true, account: true };
    expect(split(renderToString(h(AppShell, { build }))).after).toContain('data-wizard-step="4"');
  });
});

it('fits the frame below changing strip messages and restores the rounded warning offset', () => {
  const styles = new Map<string, string>();
  const root = { style: { setProperty: styles.set.bind(styles) } } as unknown as HTMLElement;
  const bar = { getBoundingClientRect: () => ({ bottom: 28.3 }) };
  const lines: { getBoundingClientRect: () => { bottom: number } }[] = [];
  const strip = { getBoundingClientRect: () => ({ bottom: 142.2 }), querySelectorAll: () => lines };
  let resize = () => {}, change = () => {};
  const unobserve = vi.fn(), disconnect = vi.fn();
  vi.stubGlobal('document', { querySelector: (selector: string) => selector.includes('safety-bar') ? bar : strip });
  vi.stubGlobal('ResizeObserver', class {
    constructor(fn: () => void) { resize = fn; }
    observe = vi.fn();
    unobserve = unobserve;
    disconnect = vi.fn();
  });
  vi.stubGlobal('MutationObserver', function Messages(fn: () => void) {
    change = fn;
    return { observe: vi.fn(), disconnect };
  });
  try {
    trackMachineStrip(root);
    expect(styles.get('--wizard-top')).toBe('143px');
    expect(styles.get('--wizard-scrim-top')).toBe('28px');
    let bottom = 183;
    lines.push({ getBoundingClientRect: () => ({ bottom }) });
    change();
    expect(styles.get('--wizard-top')).toBe('183px');
    bottom = 205.2;
    resize();
    expect(styles.get('--wizard-top')).toBe('206px');
    const removed = lines.pop();
    change();
    expect(unobserve).toHaveBeenCalledWith(removed);
    expect(styles.get('--wizard-top')).toBe('143px');
    trackSafetyBar(root);
    expect(disconnect).toHaveBeenCalledOnce();
    expect(styles.get('--wizard-top')).toBe('28px');
  } finally {
    trackSafetyBar(null);
    vi.unstubAllGlobals();
  }
});

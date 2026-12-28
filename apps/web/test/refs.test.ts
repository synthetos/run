import { beforeEach, expect, it, vi } from 'vitest';

type Refs = typeof import('../src/workspace/dialogs/refs.ts');

class Observer {
  static all: Observer[] = [];
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();
  readonly callback: () => void;
  constructor(callback: () => void) { this.callback = callback; Observer.all.push(this); }
}

function page(bottom: number | null) {
  const strip = { bottom, getBoundingClientRect: () => ({ bottom: strip.bottom ?? 0 }) };
  const win = new EventTarget();
  const add = vi.spyOn(win, 'addEventListener');
  const remove = vi.spyOn(win, 'removeEventListener');
  const doc = { defaultView: win, querySelector: vi.fn((s: string) => (s === '[data-region="machine-strip"]' && strip.bottom !== null ? strip : null)) };
  const overlay = () => {
    const el = { ownerDocument: doc, isConnected: true, style: { setProperty: vi.fn() } };
    return { el, ref: el as unknown as HTMLElement };
  };
  return { strip, win, add, remove, overlay };
}
const tick = () => new Promise<void>((resolve) => { queueMicrotask(resolve); });

let refs: Refs;
beforeEach(async () => {
  vi.unstubAllGlobals();
  vi.stubGlobal('ResizeObserver', Observer);
  Observer.all = [];
  vi.resetModules();
  refs = await import('../src/workspace/dialogs/refs.ts');
});

it('focusOnMount focuses once and ignores null', () => {
  const el = { dataset: {} as Record<string, string>, focus: vi.fn() };
  refs.focusOnMount(null);
  refs.focusOnMount(el as unknown as HTMLElement);
  refs.focusOnMount(el as unknown as HTMLElement);
  expect(el.focus).toHaveBeenCalledTimes(1);
  expect(el.dataset['focused']).toBe('1');
});

it('belowStrip starts the overlay at the rounded strip bottom', () => {
  const { overlay } = page(101.6);
  const { el, ref } = overlay();
  refs.belowStrip(ref);
  expect(el.style.setProperty).toHaveBeenCalledWith('--strip-bottom', '102px');
});

it('belowStrip sets nothing when there is no strip', () => {
  const { overlay } = page(null);
  const { el, ref } = overlay();
  refs.belowStrip(ref);
  expect(el.style.setProperty).not.toHaveBeenCalled();
});

it('a strip resize moves every tracked overlay', () => {
  const { strip, overlay } = page(80);
  const a = overlay();
  const b = overlay();
  refs.belowStrip(a.ref);
  refs.belowStrip(b.ref);
  strip.bottom = 140;
  Observer.all[0]?.callback();
  expect(a.el.style.setProperty).toHaveBeenLastCalledWith('--strip-bottom', '140px');
  expect(b.el.style.setProperty).toHaveBeenLastCalledWith('--strip-bottom', '140px');
});

it('a window resize moves the overlay (machine strip wrapping)', () => {
  const { strip, win, overlay } = page(80);
  const { el, ref } = overlay();
  refs.belowStrip(ref);
  strip.bottom = 120.2;
  win.dispatchEvent(new Event('resize'));
  expect(el.style.setProperty).toHaveBeenLastCalledWith('--strip-bottom', '120px');
});

it('drops overlays that left the page and stops watching when none are left', async () => {
  const { add, remove, overlay } = page(80);
  const { el, ref } = overlay();
  refs.belowStrip(ref);
  expect(Observer.all[0]?.observe).toHaveBeenCalledTimes(1);
  expect(add).toHaveBeenCalledWith('resize', expect.any(Function));
  el.isConnected = false;
  refs.belowStrip(null);
  await tick();
  expect(Observer.all[0]?.disconnect).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledWith('resize', add.mock.calls[0]?.[1]);
});

it('keeps watching while an overlay is still on the page', async () => {
  const { overlay } = page(80);
  const { ref } = overlay();
  refs.belowStrip(ref);
  refs.belowStrip(null);
  await tick();
  expect(Observer.all[0]?.disconnect).not.toHaveBeenCalled();
});

it('one observer serves every overlay, including a re-attached one', () => {
  const { overlay } = page(80);
  const a = overlay();
  refs.belowStrip(a.ref);
  refs.belowStrip(a.ref);
  refs.belowStrip(overlay().ref);
  expect(Observer.all).toHaveLength(1);
});

it('without ResizeObserver it still measures once and follows window resizes', () => {
  vi.stubGlobal('ResizeObserver', undefined);
  const { strip, win, overlay } = page(80);
  const { el, ref } = overlay();
  refs.belowStrip(ref);
  expect(el.style.setProperty).toHaveBeenCalledWith('--strip-bottom', '80px');
  strip.bottom = 90;
  win.dispatchEvent(new Event('resize'));
  expect(el.style.setProperty).toHaveBeenLastCalledWith('--strip-bottom', '90px');
  expect(Observer.all).toHaveLength(0);
});

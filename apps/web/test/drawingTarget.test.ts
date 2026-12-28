import { afterEach, expect, it, vi } from 'vitest';
import { drawingTarget } from '../src/preview/softwareFrame.ts';
import { FrameBudget } from '../src/preview/frameBudget.ts';

afterEach(() => vi.unstubAllGlobals());

function mount(software = true, bitmap = true) {
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', doc);
  const frames: Array<() => void> = [];
  const tasks: Array<() => void> = [];
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb));
  vi.stubGlobal('MessageChannel', function Channel() {
    const port1 = { onmessage: () => {}, close: vi.fn() };
    const port2 = { postMessage: () => tasks.push(() => port1.onmessage()), close: vi.fn() };
    return { port1, port2 };
  });
  const loseContext = vi.fn();
  const gl = {
    fenceSync: vi.fn((): object | null => ({})), flush: vi.fn(), deleteSync: vi.fn(),
    TIMEOUT_EXPIRED: 1, WAIT_FAILED: 3, clientWaitSync: vi.fn(() => 2),
    getExtension: () => ({ loseContext }), isContextLost: () => false,
    canvas: new EventTarget(),
  };
  vi.stubGlobal('OffscreenCanvas', class extends EventTarget {
    getContext() { gl.canvas = this; return gl; }
    transferToImageBitmap() { return {}; }
  });
  const transferFromImageBitmap = vi.fn();
  const direct = vi.fn(() => gl);
  const el = { getContext: (key: string) => key === 'bitmaprenderer'
    ? bitmap ? { transferFromImageBitmap } : null : direct() };
  let file = 1;
  const replace = () => { file++; };
  const unavailable = vi.fn();
  const target = drawingTarget(el as unknown as HTMLCanvasElement, software, () => file, unavailable);
  const presented = vi.fn();
  let now = 0;
  const budget = new FrameBudget({ ...target.clock, now: () => now }, { software });
  const advance = (ms: number) => { now += ms; };
  const frame = () => frames.shift()!();
  const measure = () => { while (tasks.length) tasks.shift()!(); };
  function draw() {
    budget.requestFrame(() => target.afterDraw(presented));
    frame();
  }
  return { draw, frame, measure, advance, replace, doc, gl, budget, presented, transferFromImageBitmap, unavailable, direct, loseContext };
}

it('releases the unused offscreen context before falling back to direct drawing', () => {
  const h = mount(true, false);
  expect(h.loseContext).toHaveBeenCalledBefore(h.direct);
});

it.each(['contextlost', 'null fence', 'wait failed'])('retires the stale bitmap on %s', reason => {
  const h = mount();
  h.draw();
  h.measure();
  h.frame();
  expect(h.transferFromImageBitmap).toHaveBeenCalledOnce();
  if (reason === 'null fence') h.gl.fenceSync.mockReturnValue(null);
  if (reason === 'wait failed') h.gl.clientWaitSync.mockReturnValue(3);
  if (reason === 'contextlost') h.gl.canvas.dispatchEvent(new Event('webglcontextlost'));
  else {
    h.advance(120);
    h.draw();
    if (reason === 'wait failed') h.frame();
  }
  expect(h.unavailable).toHaveBeenCalledOnce();
  expect(h.transferFromImageBitmap).toHaveBeenCalledOnce();
  h.gl.canvas.dispatchEvent(new Event('webglcontextlost'));
  expect(h.unavailable).toHaveBeenCalledOnce();
});

it('counts only the draw task even when two fences each take another 80 ms', () => {
  const h = mount();
  for (let i = 0; i < 2; i++) {
    h.gl.clientWaitSync.mockReturnValueOnce(1);
    h.draw();
    h.advance(40);
    h.measure();
    expect(h.budget.state.costMs).toBe(40);
    expect(h.presented).toHaveBeenCalledTimes(i);
    h.frame();
    h.advance(80);
    h.frame();
    h.measure();
    expect(h.presented).toHaveBeenCalledTimes(i + 1);
  }
  expect(h.budget.state.scale).toBe(0.5);
});

it.each([true, false])('ignores a draw spanning a hidden interval (software %s)', software => {
  const h = mount(software);
  h.draw();
  h.doc.hidden = true;
  h.doc.dispatchEvent(new Event('visibilitychange'));
  h.advance(400);
  h.doc.hidden = false;
  h.doc.dispatchEvent(new Event('visibilitychange'));
  if (software) h.frame();
  h.measure();
  expect(h.budget.state.costMs).toBeNull();
});

it('only timestamps the direct frame if its source is still current', () => {
  const h = mount(false);
  h.draw();
  h.replace();
  h.measure();
  expect(h.presented).not.toHaveBeenCalled();
  h.draw();
  h.measure();
  expect(h.presented).toHaveBeenCalledOnce();
});

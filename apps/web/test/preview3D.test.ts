/** Exercise the preview's renderer effects with a controllable canvas and clock. */
import { afterEach, expect, it, vi } from 'vitest';
import type { CarveFeed } from '@synthetos/gcode-view';
import { Preview3D, type Preview3DProps } from '../src/preview/Preview3D.tsx';

const hooks = vi.hoisted(() => ({
  refs: [] as { current: unknown }[],
  effects: [] as (() => void | (() => void))[],
}));
vi.mock('preact/hooks', () => ({
  useRef: (current: unknown) => {
    const ref = { current };
    hooks.refs.push(ref);
    return ref;
  },
  useState: (value: unknown) => [value, vi.fn()],
  useEffect: (fn: () => void | (() => void)) => { hooks.effects.push(fn); },
}));

afterEach(() => {
  hooks.refs.length = hooks.effects.length = 0;
  vi.useRealTimers();
});

const base: Preview3DProps = {
  segments: null, bounds: null, envelope: null, showRapids: true, highlight: -1,
  fitRequest: 0, wcsOrigin: [0, 0, 0], onUnavailable: vi.fn(),
};

it('requests the fallback once when the canvas has no WebGL2 context', () => {
  const onUnavailable = vi.fn();
  Preview3D({ ...base, onUnavailable });
  const canvas = hooks.refs[0];
  if (!canvas) throw new Error('missing canvas ref');
  canvas.current = { getContext: () => null };
  for (const effect of hooks.effects) effect();
  expect(onUnavailable).toHaveBeenCalledOnce();
});

function softwareDrawing(props: Preview3DProps) {
  Preview3D(props);
  // The first three refs are the canvas, renderer and budget. Leave the canvas unmounted
  // and exercise the drawing effects with the renderer that mount normally creates.
  const [, renderer, budget] = hooks.refs;
  if (!renderer || !budget) throw new Error('missing drawing refs');
  const draw = {
    setScene: vi.fn(), setPathOffset: vi.fn(), setEnvelope: vi.fn(), clear: vi.fn(), setWcsOrigin: vi.fn(),
    setRapidsVisible: vi.fn(), setHighlight: vi.fn(), setPlanner: vi.fn(), setToolSpin: vi.fn(),
    setToolMarker: vi.fn(), setToolShape: vi.fn(), setToolColors: vi.fn(), setToolFocus: vi.fn(),
    updateCarve: vi.fn(), setCarve: vi.fn(),
  };
  renderer.current = draw;
  budget.current = { state: { light: 'software' }, setJobRunning: vi.fn(), warmUp: vi.fn() };
  const cleanup = hooks.effects.map((effect) => effect());
  return { draw, dispose: () => { for (const release of cleanup) release?.(); } };
}

it('clears a removed path before restoring the origin and prefers a live marker to the preview', () => {
  const { draw } = softwareDrawing({ ...base, toolMarker: [1, 2, 3], previewMarker: [4, 5, 6] });
  expect(draw.clear).toHaveBeenCalledBefore(draw.setWcsOrigin);
  expect(draw.setToolMarker).toHaveBeenCalledWith([1, 2, 3], false);
});

it('gives the renderer the path’s place before the scene it frames with it', () => {
  const scene = { solids: [], rings: [] };
  const { draw } = softwareDrawing({ ...base, scene, pathOffset: [1, 2, 3] });
  expect(draw.setPathOffset).toHaveBeenCalledWith([1, 2, 3]);
  expect(draw.setPathOffset).toHaveBeenCalledBefore(draw.setScene);
});

it('batches carve patches for two seconds during a software-rendered job and cancels queued work on cleanup', () => {
  vi.useFakeTimers();
  const off = vi.fn();
  const listeners: Parameters<CarveFeed['subscribe']>[0][] = [];
  const carve: CarveFeed = { subscribe: (listener) => { listeners.push(listener); return off; } };
  const planner = { cutEnd: 0, execEnd: 1, queuedEnd: 3, starving: false };
  const { draw, dispose } = softwareDrawing({ ...base, carve, planner });
  const patch = listeners[0]?.patch;
  if (!patch) throw new Error('no carve listener');
  patch({ x: 1, y: 0, w: 2, h: 1 });
  patch({ x: 3, y: 1, w: 1, h: 2 });
  vi.advanceTimersByTime(1999);
  expect(draw.updateCarve).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(draw.updateCarve).toHaveBeenCalledWith({ x: 1, y: 0, w: 3, h: 3 });
  patch({ x: 0, y: 0, w: 1, h: 1 });
  dispose();
  vi.advanceTimersByTime(2000);
  expect(draw.updateCarve).toHaveBeenCalledOnce();
  expect(off).toHaveBeenCalledOnce();
  expect(draw.setCarve).toHaveBeenCalledWith(null);
});

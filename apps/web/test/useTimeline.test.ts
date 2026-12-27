import { expect, it, vi } from 'vitest';
import { useTimeline } from '../src/preview/useTimeline.ts';

// Reproduce the render before cleanup of the preceding effect.
const state = vi.hoisted(() => ({ previous: null as unknown }));
vi.mock('preact/hooks', () => ({
  useMemo: (read: () => unknown) => read(),
  useState: () => [state.previous, vi.fn()],
  useEffect: vi.fn(),
}));

it('never offers the previous timeline while a changed rapid rate awaits preparation', () => {
  const segments = { vertices: new Float32Array(), kinds: new Uint8Array(), lineToVertex: new Uint32Array(40_000) };
  const source = { segments, feeds: new Float32Array(), timing: null, rapidMmPerMin: 1200 };
  const timeline = { total: 7, at: Float64Array.of(0, 7) };
  state.previous = { source, timeline };
  expect(useTimeline(source)).toBe(timeline);
  expect(useTimeline({ ...source, rapidMmPerMin: 600 })).toBeNull();
});

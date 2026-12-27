import { afterEach, expect, it, vi } from 'vitest';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { usePlay } from '../src/preview/usePlay.ts';
import { useCarve, type CarveInput } from '../src/preview/useCarve.ts';
import { createTipSource } from '../src/preview/carveFollow.ts';

// The probe renders no elements. Let Preact run real effects and cleanups.
const host = { childNodes: [] } as unknown as HTMLElement;
async function mount<T>(read: () => T) {
  let current: T;
  function Probe(_props: { revision: number }) {
    current = read();
    return null;
  }
  let revision = 0;
  const refresh = () => act(() => { render(h(Probe, { revision: ++revision }), host); });
  await refresh();
  return { get value() { return current; }, refresh };
}

afterEach(async () => {
  await act(() => { render(null, host); });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const source = new TextEncoder().encode('G21 G90\nG1 X10 F600\nG1 X20\n');
const result = analyseBytes(source, { dialect: 'tinyg-en', mode: 'full' }).result;
const { segments, feeds } = result;

it('steps past modal lines under reduced motion and clears the marker when preview becomes unavailable', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  let allowed = true;
  const play = await mount(() => usePlay({ segments, feeds, allowed }));
  const marker = vi.fn();
  play.value.feed.subscribe(marker);
  await act(() => play.value.play());
  expect(play.value.active).toBe(false);
  await act(() => play.value.step());
  expect(play.value.completed).toBe(2);
  expect(marker).toHaveBeenLastCalledWith([10, 0, 0]);
  expect(play.value.playing).toBe(false);
  allowed = false;
  await play.refresh();
  expect(play.value.active).toBe(false);
  expect(marker).toHaveBeenLastCalledWith(null);
  await act(() => play.value.step());
  expect(play.value.active).toBe(false);
});

it('pauses at the programmed speed multiplier and scrubs while paused', async () => {
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  let now = 0;
  const play = await mount(() => usePlay({ segments, feeds, allowed: true, now: () => now }));
  const marker = vi.fn();
  play.value.feed.subscribe(marker);
  await act(() => play.value.play());
  await act(() => play.value.setSpeed(2));
  now = 250;
  await act(() => play.value.pause());
  expect(marker).toHaveBeenLastCalledWith([5, 0, 0]);
  await act(() => play.value.seekLine(2));
  expect(marker).toHaveBeenLastCalledWith([10, 0, 0]);
  expect(play.value.playing).toBe(false);
  expect(play.value.active).toBe(true);
});

it('follows the preview tip, returns to the scrubber and releases the carve worker when disabled', async () => {
  vi.useFakeTimers();
  const postMessage = vi.fn();
  const terminate = vi.fn();
  const tips = createTipSource();
  const input: CarveInput = {
    enabled: false, result, tips, target: 1, pathOffset: [0, 0, 0],
    layers: { solids: [{ kind: 'box', min: [0, 0, -5], max: [25, 20, 0], color: [1, 1, 1, 1], tag: 'stock' }], rings: [] },
    spawn: () => ({ postMessage, terminate, onmessage: null, onerror: null }),
  };
  let enabled = false;
  const carve = await mount(() => useCarve({ ...input, enabled }));
  expect(carve.value.feed).toBeNull();
  expect(postMessage).not.toHaveBeenCalled();
  enabled = true;
  await carve.refresh();
  expect(carve.value.info?.top).toBe(0);
  const tip = { vertex: 2, t: 0.5 };
  tips.set({ target: 2, tip });
  vi.advanceTimersByTime(50);
  expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'seek', target: 2, tip }));
  tips.set(null);
  vi.advanceTimersByTime(50);
  expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'seek', target: 1 }));
  expect(postMessage.mock.calls.filter(([m]) => m.type === 'file')).toHaveLength(1);
  enabled = false;
  await carve.refresh();
  expect(terminate).toHaveBeenCalledOnce();
  expect(carve.value.info).toBeNull();
});

it('discards a large play timeline when the file closes or the rapid rate changes', async () => {
  vi.useFakeTimers();
  const kinds = new Uint8Array(40_000).fill(1);
  const path = { vertices: Float32Array.from({ length: kinds.length * 3 }, (_, i) => i), kinds, lineToVertex: Uint32Array.of(0, kinds.length) };
  let rapidMmPerMin = 1500;
  let open = true;
  const play = await mount(() => usePlay({ segments: open ? path : null, feeds, allowed: true, rapidMmPerMin }));
  await act(async () => { await vi.runAllTimersAsync(); });
  expect(play.value.available).toBe(true);
  rapidMmPerMin = 900;
  await play.refresh();
  expect(play.value.active).toBe(false);
  open = false;
  await play.refresh();
  await act(async () => { await vi.runAllTimersAsync(); });
  expect(play.value.available).toBe(false);
});

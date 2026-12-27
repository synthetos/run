import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';
import { useActiveTool } from '../src/preview/useActiveTool.ts';
import { useLiveFollower } from '../src/preview/useLiveFollower.ts';

const bytes = new TextEncoder().encode('G21 G90\nT2 M6\nG1 X1 F600\nG1 X2\n');
const { result } = analyseBytes(bytes, { dialect: 'tinyg-en', mode: 'full' });

async function probe<T>(read: () => T) {
  const host = { childNodes: [] } as unknown as HTMLElement;
  let value: T;
  let revision = 0;
  function Probe(_props: { revision: number }) {
    value = read();
    return null;
  }
  const refresh = () => act(() => { render(h(Probe, { revision: ++revision }), host); });
  await refresh();
  return { refresh, get current() { return value; }, close: () => act(() => { render(null, host); }) };
}

it('holds the final carve target after a job ends until the user scrubs', async ({ onTestFinished }) => {
  let active = true;
  let scrub = 0;
  const view = await probe(() => useLiveFollower({ key: 'demo', active, target: 2 }, scrub, result.segments, null));
  onTestFinished(view.close);
  const listener = vi.fn();
  const unsubscribe = view.current.subscribe(listener);
  onTestFinished(unsubscribe);
  expect(listener).toHaveBeenLastCalledWith({ target: 2, tip: null });
  active = false;
  await view.refresh();
  expect(listener).toHaveBeenCalledOnce();
  scrub = 1;
  await view.refresh();
  expect(listener).toHaveBeenLastCalledWith(null);
});

it('uses the executing job change for the marker without altering the preview tool table', async ({ onTestFinished }) => {
  let board = 4;
  let executing: number | null = null;
  const marker = await probe(() => useActiveTool(result, 3, executing === null ? null :
    { executing, toolChange: { line: 2, tool: 3 } }, board));
  onTestFinished(marker.close);
  expect(marker.current?.number).toBe(4);
  executing = 3;
  await marker.refresh();
  expect(marker.current?.number).toBe(3);
  executing = null;
  board = 0;
  await marker.refresh();
  expect(marker.current?.number).toBe(2);
});

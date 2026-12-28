import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { DrawingWorker, drawingQueue } from '../src/gcode-worker/drawingClient.ts';
import type { TopView } from '../src/gcode-worker/drawing.ts';
import type { WorkerLike } from '../src/gcode-worker/client.ts';
import { PreviewSvg } from '../src/preview/PreviewSvg.tsx';
import { all, root, type El } from './tree.ts';

const host = { childNodes: [] } as unknown as HTMLElement;
const segments = {
  kinds: new Uint8Array(9000),
  vertices: new Float32Array(27000),
  lineToVertex: new Uint32Array([1, 9000]),
};
afterEach(async () => {
  await act(() => render(null, host));
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function stubChannel() {
  vi.stubGlobal('MessageChannel', class {
    port1 = { close() {}, onmessageerror: vi.fn(), onmessage: (_: unknown) => {} };
    port2 = {
      fail: () => this.port1.onmessageerror(),
      postMessage: (data: unknown) => this.port1.onmessage({ data }),
    };
  });
}

async function mount() {
  vi.useFakeTimers();
  const replies: (() => void)[] = [];
  const positions: number[] = [];
  const terminate = vi.fn();
  const spawn = vi.fn(() => ({
    terminate,
    postMessage({ input }: { input: TopView }, [port]: MessagePort[]) {
      const pos = input.options.highlightLine!;
      positions.push(pos);
      replies.push(() => port!.postMessage({ p: { feed: 'M0 0L' + pos + ' 0', viewBox: '0 0 2 2' }, grid: {} }));
    },
  } as unknown as WorkerLike));
  stubChannel();
  let tree: El;
  function Probe({ highlight, x, showRapids }: { highlight: number; x: number; showRapids: boolean }) {
    tree = root(h(PreviewSvg, { segments, highlight, showRapids, envelope: null, pathOffset: [x, 0, 0] }));
    return null;
  }
  const change = (highlight: number, x = 0, showRapids = true) => act(() => {
    render(h(DrawingWorker.Provider, { value: spawn }, h(Probe, { highlight, x, showRapids })), host);
  });
  const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(100); });
  const reply = () => act(async () => { replies.shift()!(); await vi.advanceTimersByTimeAsync(0); });
  const feed = () => all(tree, el => el.props['class'] === 'pv-feed')[0]?.props['d'];
  const busy = () => tree.props['aria-busy'];
  await change(1);
  await flush();
  await reply();
  expect(feed()).toBe('M0 0L1 0');
  return { change, flush, reply, feed, busy, spawn, terminate, positions };
}

it('retains the last path during scrubbing, coalesces edits, and discards different geometry', async () => {
  const view = await mount();
  await view.change(2);
  expect(view.feed()).toBe('M0 0L1 0');
  expect(view.busy()).toBe('true');
  await view.change(3);
  await view.change(4, 0, false);
  expect(view.feed()).toBe('M0 0L1 0');
  await view.flush();
  expect(view.positions).toEqual([1, 4]);
  await view.reply();
  expect(view.feed()).toBe('M0 0L4 0');
  expect(view.busy()).toBeUndefined();
  await view.change(4, 5);
  expect(view.feed()).toBeUndefined();
  expect(view.spawn).toHaveBeenCalledTimes(1);
  await act(() => render(null, host));
  expect(view.terminate).toHaveBeenCalledTimes(1);
});

it('ignores superseded replies and runs only the last queued position', async () => {
  const view = await mount();
  await view.change(2);
  await view.flush();
  await view.change(3);
  await view.flush();
  await view.change(4);
  await view.flush();
  expect(view.positions).toEqual([1, 2]);
  await view.reply();
  expect(view.positions).toEqual([1, 2, 4]);
  expect(view.feed()).toBe('M0 0L1 0');
  expect(view.busy()).toBe('true');
  await view.reply();
  expect(view.feed()).toBe('M0 0L4 0');
});

it('draws a supplied list without a worker factory', async () => {
  vi.useFakeTimers();
  let tree: El | undefined;
  function Probe() {
    tree = root(h(PreviewSvg, { segments, highlight: 0, showRapids: true, envelope: null }));
    return null;
  }
  await act(() => render(h(Probe, {}), host));
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(tree?.props['data-preview']).toBe('svg');
});

it.each(['error', 'messageerror'] as const)('replaces a worker after %s and delivers the next drawing', async failure => {
  vi.useFakeTimers();
  const first = { terminate: vi.fn(), onerror: vi.fn(), postMessage: vi.fn() };
  const next = { terminate: vi.fn(), postMessage: vi.fn() };
  const spawn = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(next);
  const data = { p: { feed: 'M0 0L2 0' }, grid: {} };
  stubChannel();
  first.postMessage.mockImplementationOnce((_, [port]) => failure === 'error' ? first.onerror() : port.fail());
  next.postMessage.mockImplementationOnce((_, [port]) => port.postMessage(data));
  const queue = drawingQueue(spawn);
  const finish = vi.fn();
  queue.replace({ list: segments, options: { highlightLine: 1 } }, finish);
  await vi.advanceTimersByTimeAsync(100);
  expect(finish).toHaveBeenCalledExactlyOnceWith(null);
  queue.replace({ list: segments, options: { highlightLine: 2 } }, finish);
  await vi.advanceTimersByTimeAsync(100);
  expect(spawn).toHaveBeenCalledTimes(2);
  expect(first.terminate).toHaveBeenCalledTimes(1);
  expect(first.postMessage).toHaveBeenCalledTimes(1);
  expect(finish).toHaveBeenNthCalledWith(2, data);
  queue.close();
  expect(next.terminate).toHaveBeenCalledTimes(1);
});

import { afterEach, expect, it, vi } from 'vitest';
import { createGcodePreviewClient, type WorkerLike } from '../src/gcode-worker/client.ts';
import { analyseBytes } from '../src/gcode-worker/pipeline.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function receive(hidden: boolean) {
  vi.useFakeTimers();
  const frame = vi.fn(() => 7);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden }));
  vi.stubGlobal('requestAnimationFrame', frame);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const worker: WorkerLike = { onmessage: null, onerror: null, postMessage() {}, terminate() {} };
  const client = createGcodePreviewClient(() => worker);
  const request = { dialect: 'tinyg-en', mode: 'auto' } as const;
  const result = { ...analyseBytes(new TextEncoder().encode('G0 X1'), request).result, fileLines: 1_000_000 };
  const delivered = vi.fn();
  void client.load(new Blob([]), request).then(delivered);
  worker.onmessage?.(new MessageEvent('message', { data: { type: 'result', id: 1, result } }));
  return { frame, delivered, result };
}

it('does not request a frame when the page was already hidden at arrival', async () => {
  const { frame, delivered, result } = receive(true);
  expect(frame).not.toHaveBeenCalled();
  await vi.runAllTimersAsync();
  expect(delivered).toHaveBeenCalledWith(result);
});

it('delivers once when a visible page receives neither frames nor visibility events', async () => {
  const { delivered, result } = receive(false);
  await vi.advanceTimersByTimeAsync(300);
  expect(delivered).toHaveBeenCalledWith(result);
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.runAllTimersAsync();
  expect(delivered).toHaveBeenCalledOnce();
});

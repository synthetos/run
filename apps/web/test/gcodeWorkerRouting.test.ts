import { afterEach, expect, it, vi } from 'vitest';

const handle = vi.hoisted(() => vi.fn());
vi.mock('../src/gcode-worker/handler.ts', () => ({ createGcodeHandler: () => handle }));

afterEach(() => vi.unstubAllGlobals());

it('routes drawing and report work on one worker and leaves other messages to the preview handler', async () => {
  const listen = vi.fn();
  vi.stubGlobal('addEventListener', listen);
  await import('../src/gcode-worker/gcode.worker.ts');
  const receive = listen.mock.calls.find(([type]) => type === 'message')![1];
  const request = (data: unknown) => {
    const postMessage = vi.fn();
    receive({ data, ports: [{ postMessage }] });
    return postMessage;
  };
  const file = new Blob(['<rect width="12" height="7"/>']);
  const drawing = request({ type: 'outline', file, name: 'part.svg' });
  const report = request({ type: 'report', work: { job: 'tail', jsonl: '{"t":0,"dir":"rx","hex":"4142"}' } });
  const badDrawing = request({ type: 'topView', input: null });
  const badReport = request({ type: 'report', work: { job: 'file', program: null } });
  const other = { type: 'unknown' };
  receive({ data: other, ports: [] });
  await vi.waitFor(() => {
    expect(drawing).toHaveBeenCalledExactlyOnceWith({ parsed: expect.objectContaining({ width: 12, depth: 7 }) });
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ lines: 1, text: '+0.000 ← AB' }));
    expect(badDrawing).toHaveBeenCalledExactlyOnceWith(null);
    expect(badReport).toHaveBeenCalledExactlyOnceWith(null);
  });
  expect(handle).toHaveBeenCalledExactlyOnceWith(other);
});

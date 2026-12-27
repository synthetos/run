import { expect, it, vi } from 'vitest';
import type { FrameClock } from '../src/preview/frameBudget.ts';
import { presentingClock } from '../src/preview/softwareFrame.ts';

function harness() {
  const frames: Array<() => void> = [];
  const next = () => frames.shift()!();
  const clock: FrameClock = {
    frame: fn => { frames.push(fn); }, afterFrame: fn => fn(), now: () => 0,
    setTimeout: vi.fn(), clearTimeout: vi.fn(), dispose: vi.fn(),
  };
  const gl = {
    canvas: { width: 100, height: 50 }, fenceSync: () => ({}), flush: vi.fn(),
    clientWaitSync: vi.fn().mockReturnValueOnce(1).mockReturnValue(2), TIMEOUT_EXPIRED: 1,
    deleteSync: vi.fn(), isContextLost: () => false,
  };
  let source = 0;
  const replace = () => { source++; };
  const events: string[] = [];
  const proxy = presentingClock(clock, gl as unknown as WebGL2RenderingContext, () => events.push('show'), () => source);
  proxy.afterFrame(() => events.push('measure'));
  proxy.frame(() => events.push('draw'));
  return { next, frames, gl, events, proxy, replace };
}

it('polls with zero timeout, presents before measuring and lets the queued draw follow', () => {
  const { next, gl, events } = harness();
  next();
  expect(gl.clientWaitSync).toHaveBeenCalledWith(expect.anything(), 0, 0);
  expect(events).toEqual([]);
  next();
  expect(events).toEqual(['show', 'measure']);
  next();
  expect(events).toEqual(['show', 'measure', 'draw']);
  expect(gl.deleteSync).toHaveBeenCalledOnce();
});

it.each(['resize', 'replacement'])('drops a stale frame after %s', reason => {
  const { next, gl, events, replace } = harness();
  next();
  if (reason === 'resize') gl.canvas.width++;
  else replace();
  next();
  next();
  expect(events).toEqual(['draw']);
});

it('releases the fence and drops a pending draw on disposal', () => {
  const { next, frames, gl, events, proxy } = harness();
  proxy.dispose?.();
  next();
  expect(gl.deleteSync).toHaveBeenCalledOnce();
  expect(frames).toHaveLength(0);
  expect(events).toEqual([]);
});

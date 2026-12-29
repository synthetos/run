import { afterEach, expect, it, vi } from 'vitest';
import { pendantView } from '../src/pendant/pendantView.ts';
import { publish } from '../src/pendant/publish.ts';
import type { LiveView } from '../src/workspace/model.ts';
import type { Watch } from '../src/cloud/pendant/messages.ts';

function view(overlays: string[] = [], units: string | null = 'mm', age = 0): LiveView {
  return {
    receivedAt: 100, now: 100 + age, staleSince: null,
    backup: { secret: 'hidden' },
    message: {
      lag: { redMs: 1000 },
      dro: { marker: { units, x: 1, y: 2, z: -1, ageMs: 10, lag: 'fresh' } },
      snapshot: {
        base: 'IDLE_UNHOMED', overlays, facts: ['private'],
        live: { machineClass: 'running', override: 125 },
        job: { phase: 'running', total: 4, executing: { n: 1, line: 23 }, name: 'private' },
      },
    },
  } as unknown as LiveView;
}

afterEach(() => vi.useRealTimers());

it('projects only state, work XYZ in mm and percent, with the held band', () => {
  expect(pendantView(view([], 'in'), 'held')).toEqual({
    kind: 'status', state: 'held', position: [25.4, 50.8, -25.4], progress: 25,
  });
  expect(pendantView(view([], null), null).position).toBeNull();
  expect(pendantView(view([], 'mm', 1000), null).position).toBeNull();
  expect(pendantView(view(), null, 1200).position).toBeNull();
});

it('marks unknown reports without inventing a position or progress', () => {
  expect(pendantView(view(['UNKNOWN']), null).state).toBe('unknown');
  const input = view();
  const message = input.message;
  if (!message) throw new Error();
  const missing = { ...message, snapshot: { ...message.snapshot, live: {}, job: null } };
  expect(pendantView({ ...input, message: missing } as LiveView, 'held')).toEqual({
    kind: 'status', state: 'unknown', progress: null, position: [1, 2, -1],
  });
  const dro = { ...message.dro, marker: { ...message.dro.marker, z: NaN } };
  expect(pendantView({ ...input, message: { ...message, dro } } as LiveView, null).position).toBeNull();
});

it.each(['STALE', 'LOST', 'FAULT'])('clears stale readings on %s', overlay => {
  expect(pendantView(view([overlay]), null)).toEqual({
    kind: 'status', state: 'stale', position: null, progress: null,
  });
});

it('flushes one last change at the rate deadline between periodic samples', () => {
  vi.useFakeTimers();
  let live = view();
  let notify = () => {};
  const frames: Watch[] = [];
  const publisher = publish(() => pendantView(live, null), item => frames.push(item), fn => {
    notify = fn;
    return () => {};
  }, vi.fn());
  vi.advanceTimersByTime(175);
  live = { ...live, message: null };
  notify();
  vi.advanceTimersByTime(1);
  live = view();
  notify();
  vi.advanceTimersByTime(98);
  expect(frames.at(-1)).toEqual({ kind: 'log', line: 'disconnected' });
  vi.advanceTimersByTime(1);
  expect(frames.at(-1)).toEqual({ kind: 'log', line: 'running' });
  publisher.stop();
  expect(vi.getTimerCount()).toBe(0);
});

it('publishes from live events and answered ticks with all timers suspended', () => {
  vi.useFakeTimers();
  const frames: Watch[] = [];
  let live = view();
  let notify = () => {};
  const unsubscribe = vi.fn();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const publisher = publish(() => pendantView(live, null), item => frames.push(item), fn => {
    notify = fn;
    return unsubscribe;
  }, vi.fn());
  live = { ...live, message: null };
  clock.mockReturnValue(99);
  notify();
  expect(frames).toHaveLength(1);
  clock.mockReturnValue(125);
  notify();
  expect(frames.at(-1)).toEqual({ kind: 'log', line: 'disconnected' });
  live = view();
  clock.mockReturnValue(500);
  publisher.sample();
  expect(frames.at(-1)).toEqual({ kind: 'log', line: 'running' });
  publisher.stop();
  expect(unsubscribe).toHaveBeenCalledOnce();
  clock.mockRestore();
});

it('sends changed status at most ten times per second and logs only state transitions', () => {
  vi.useFakeTimers();
  const frames: Watch[] = [];
  let live = view();
  const { stop } = publish(() => pendantView(live, null), item => frames.push(item), () => () => {}, vi.fn());
  expect(frames).toEqual([{ kind: 'status', state: 'running', position: [1, 2, -1], progress: 25 }]);
  vi.advanceTimersByTime(200);
  live = { ...live, message: null };
  vi.advanceTimersByTime(99);
  expect(frames).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(frames.slice(1)).toEqual([
    { kind: 'status', state: 'disconnected', position: null, progress: null },
    { kind: 'log', line: 'disconnected' },
  ]);
  stop();
  expect(vi.getTimerCount()).toBe(0);
});

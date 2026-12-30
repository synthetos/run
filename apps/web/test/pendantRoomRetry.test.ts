import { expect, it, vi } from 'vitest';
import { RoomRetry, type Notify } from '../src/cloud/pendantV2/roomRetry.ts';

it('closes before replacement, ignores stale replies and does not charge local timeouts', () => {
  const events: string[] = [];
  vi.useFakeTimers();
  try {
    const r = new RoomRetry(() => 0.5);
    const dial = vi.fn((_notify: Notify) => { events.push('dial'); return () => { events.push('close'); }; });
    r.start('standing', dial);
    vi.advanceTimersByTime(3000);
    expect(events).toEqual(['dial','close','dial']);
    r.wake();
    expect(events.slice(-2)).toEqual(['close','dial']);
    dial.mock.calls[1]![0]('open');
    vi.advanceTimersByTime(2000);
    expect(events.at(-1)).toBe('close');
    vi.advanceTimersByTime(1000);
    dial.mock.calls[3]![0]('open');
    r.wake();
    vi.advanceTimersByTime(60000);
    expect(dial).toHaveBeenCalledTimes(4);
    r.start('session', dial);
    expect(events.slice(-2)).toEqual(['close','dial']);
    r.stop();
    vi.advanceTimersByTime(10000);
    expect(events.at(-1)).toBe('close');
  } finally { vi.useRealTimers(); }
});

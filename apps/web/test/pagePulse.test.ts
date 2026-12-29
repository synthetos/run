import { expect, it, vi } from 'vitest';
import { startPagePulse } from '../src/live/pagePulse.ts';

it('sends initial visibility, changes and one visible pulse per 500 ms with the current epoch', () => {
  vi.useFakeTimers();
  try {
    const page = Object.assign(new EventTarget(), { hidden: false });
    const postMessage = vi.fn();
    const bind = startPagePulse({ postMessage }, page);
    vi.advanceTimersByTime(499);
    expect(postMessage).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    page.hidden = true;
    page.dispatchEvent(new Event('visibilitychange'));
    bind(2);
    bind(2);
    vi.advanceTimersByTime(15000);
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(postMessage.mock.calls.map(([m]) => [m.epoch, m.sequence, m.visible])).toEqual([
      [0, 1, true], [0, 2, true], [0, 3, false], [2, 4, false], [2, 5, true],
    ]);
  } finally { vi.useRealTimers(); }
});

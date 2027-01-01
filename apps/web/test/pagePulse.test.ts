import { expect, it, vi } from 'vitest';
import { startPagePulse, tellLeaving } from '../src/machine-worker/pagePulse.ts';

it('sends initial visibility, changes and one visible pulse per 500 ms with the current epoch', () => {
  vi.useFakeTimers();
  try {
    const page = Object.assign(new EventTarget(), { hidden: false });
    const postMessage = vi.fn();
    const bind = startPagePulse({ postMessage }, page);
    bind(1, true);
    vi.advanceTimersByTime(499);
    expect(postMessage).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    page.hidden = true;
    page.dispatchEvent(new Event('visibilitychange'));
    bind(2, true);
    bind(2, true);
    vi.advanceTimersByTime(15000);
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(postMessage.mock.calls.map(([m]) => [m.epoch, m.sequence, m.visible])).toEqual([
      [0, 1, true], [1, 2, true], [1, 3, true], [1, 4, false], [2, 5, false], [2, 6, true],
    ]);
  } finally { vi.useRealTimers(); }
});

it('cancels the interval at disconnect and restarts on a new session', () => {
  vi.useFakeTimers();
  try {
    const page = Object.assign(new EventTarget(), { hidden: false });
    const postMessage = vi.fn();
    const bind = startPagePulse({ postMessage }, page);
    bind(1, true);
    bind(1, false);
    expect(vi.getTimerCount()).toBe(0);
    const count = postMessage.mock.calls.length;
    vi.advanceTimersByTime(1000);
    expect(postMessage).toHaveBeenCalledTimes(count);
    bind(2, true);
    expect(vi.getTimerCount()).toBe(1);
  } finally { vi.useRealTimers(); }
});

it('says once that the page is leaving, and nothing when it is only put aside', () => {
  const win = new EventTarget();
  const postMessage = vi.fn();
  tellLeaving({ postMessage }, win);
  win.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
  expect(postMessage).not.toHaveBeenCalled();
  win.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }));
  expect(postMessage.mock.calls).toEqual([[{ kind: 'pageLeaving' }, []]]);
});

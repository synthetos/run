import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CLICK_MS, pressWatch } from '../src/workspace/dialogs/pressHeld.ts';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function watched() {
  const page = new EventTarget();
  vi.stubGlobal('window', page);
  const { held, listen } = pressWatch();
  const stop = listen();
  return { held, stop, send: (type: string) => page.dispatchEvent(new Event(type)) };
}

it.each([['pointerdown', 'pointerup'], ['pointerdown', 'pointercancel'], ['pointerdown', 'blur'], ['keydown', 'keyup']])('%s holds until the click after %s has had its time', (down, up) => {
  const { held, send } = watched();
  expect(held.value).toBe(false);
  send(down);
  vi.advanceTimersByTime(60_000);
  expect(held.value).toBe(true);
  send(up);
  vi.advanceTimersByTime(CLICK_MS - 1);
  expect(held.value).toBe(true);
  vi.advanceTimersByTime(1);
  expect(held.value).toBe(false);
});

it('a second press within that time holds again', () => {
  const { held, send } = watched();
  send('pointerdown');
  send('pointerup');
  vi.advanceTimersByTime(CLICK_MS - 1);
  send('pointerdown');
  vi.advanceTimersByTime(CLICK_MS * 2);
  expect(held.value).toBe(true);
});

it('stops listening, and leaves nothing held', () => {
  const { held, stop, send } = watched();
  send('pointerdown');
  stop();
  expect(held.value).toBe(false);
  send('pointerdown');
  expect(held.value).toBe(false);
});

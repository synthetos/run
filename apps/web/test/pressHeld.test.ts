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
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', doc);
  const { held, listen } = pressWatch();
  const stop = listen();
  const send = (type: string, id: number | string = 1) => page.dispatchEvent(
    Object.assign(new Event(type), { pointerId: id, code: id }),
  );
  const hide = () => { doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange')); };
  return { held, stop, send, hide };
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

it.each([
  ['pointerdown', 'pointerup', 2],
  ['keydown', 'keyup', 'Enter'],
] as const)('waits for the remaining pointer after %s and a pointer overlap', (down, up, id) => {
  const { held, send } = watched();
  send(down, id);
  send('pointerdown', 1);
  send(up, id);
  vi.advanceTimersByTime(CLICK_MS * 2);
  expect(held.value).toBe(true);
  send('pointerup', 1);
  vi.advanceTimersByTime(CLICK_MS - 1);
  expect(held.value).toBe(true);
  vi.advanceTimersByTime(1);
  expect(held.value).toBe(false);
});

it('tracks distinct keys, counting repeats once', () => {
  const { held, send } = watched();
  send('keydown', 'ShiftLeft');
  send('keydown', 'KeyA');
  send('keydown', 'KeyA');
  send('keyup', 'ShiftLeft');
  vi.advanceTimersByTime(CLICK_MS);
  expect(held.value).toBe(true);
  send('keyup', 'KeyA');
  vi.advanceTimersByTime(CLICK_MS);
  expect(held.value).toBe(false);
});

it.each(['blur', 'hidden'])('forgets held keys and pointers on %s even if both releases are lost', reason => {
  const { held, send, hide } = watched();
  send('keydown', 'Space');
  send('pointerdown', 3);
  if (reason === 'blur') send('blur');
  else hide();
  vi.advanceTimersByTime(CLICK_MS);
  expect(held.value).toBe(false);
  send('pointerdown', 4);
  send('pointercancel', 4);
  vi.advanceTimersByTime(CLICK_MS);
  expect(held.value).toBe(false);
});

it.each(['MetaLeft', 'MetaRight'])('releases shortcut keys missing their keyup on %s without releasing pointers', meta => {
  const { held, send } = watched();
  send('keydown', meta);
  send('keydown', 'KeyC');
  send('keyup', meta);
  vi.advanceTimersByTime(CLICK_MS);
  expect(held.value).toBe(false);

  send('pointerdown', 5);
  send('keydown', meta);
  send('keydown', 'KeyS');
  send('keyup', meta);
  vi.advanceTimersByTime(CLICK_MS);
  expect(held.value).toBe(true);
  send('pointerup', 5);
  vi.advanceTimersByTime(CLICK_MS);
  expect(held.value).toBe(false);
});

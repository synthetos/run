/** DP-1: the second press of a double press does nothing on a control that has just come under the finger. */
import { expect, it, vi } from 'vitest';
import { PRESS_GUARD_MS, pressGuard } from '../src/workspace/pressGuard.ts';

type Handlers = ReturnType<typeof pressGuard>;

/** One control in the page: drawn again at every render, as Preact does (the old ref gets null, the new one the element). */
function control(tagName = 'BUTTON', ms?: number) {
  const el = { tagName } as unknown as HTMLElement;
  const act = vi.fn();
  let now: Handlers | undefined;
  let clock = 0;
  const event = (at: number, more: object) => {
    clock = at;
    return { timeStamp: at, currentTarget: el, target: el, preventDefault: vi.fn(), ...more };
  };
  const draw = (at: number, enabled = true, tick?: 'missing' | 'set') => {
    clock = at;
    now?.ref(null);
    now = pressGuard(enabled, act, { now: () => clock, tick, ...(ms === undefined ? {} : { ms }) });
    now.ref(el);
  };
  const click = (at: number, detail: number, more: object = {}) => {
    const e = event(at, { detail, ...more });
    now!.onClick(e as unknown as MouseEvent);
    return e;
  };
  return {
    act, draw, click,
    down: (at: number) => now!.onPointerDown(event(at, {}) as unknown as PointerEvent),
    key: (at: number, key: string, repeat: boolean) => {
      const e = event(at, { key, repeat });
      now!.onKeyDown(e as unknown as KeyboardEvent);
      return e;
    },
  };
}

it('a press takes only when it began 500 ms after the control was drawn', () => {
  for (const [at, taken] of [[50, 0], [150, 0], [400, 0], [PRESS_GUARD_MS - 1, 0], [PRESS_GUARD_MS, 1]] as const) {
    const c = control();
    c.draw(1000);
    c.down(1000 + at);
    c.click(1000 + at + 80, 1);
    expect([at, c.act.mock.calls.length]).toEqual([at, taken]);
  }
});

it('a control can ask for a longer time', () => {
  const c = control('BUTTON', 1000);
  c.draw(0);
  for (const at of [500, 999, 1000]) {
    c.down(at);
    c.click(at, 1);
    expect([at, c.act.mock.calls.length]).toEqual([at, at === 1000 ? 1 : 0]);
  }
});

it('a press held from before the time and let go after it does nothing', () => {
  const c = control();
  c.draw(0);
  c.down(300);
  expect(c.click(900, 1).preventDefault).toHaveBeenCalledOnce();
  expect(c.act).not.toHaveBeenCalled();
});

it('a pointer click without its own press on this control does nothing, also after an earlier press', () => {
  const c = control();
  c.draw(0);
  c.click(2000, 1);
  expect(c.act).not.toHaveBeenCalled();
  c.down(3000);
  c.click(3080, 1);
  c.click(3200, 1);
  expect(c.act).toHaveBeenCalledOnce();
});

it('the time starts again when the control becomes enabled, not at every other drawing', () => {
  const c = control();
  c.draw(0, false);
  c.draw(5000, true);
  c.down(5300);
  c.click(5350, 1);
  expect(c.act).not.toHaveBeenCalled();
  c.draw(5400, true);
  c.down(5500);
  c.draw(5520, true);
  c.click(5560, 1);
  expect(c.act).toHaveBeenCalledOnce();
});

it('the person\'s own tick makes no new wait; the time since the first drawing still counts', () => {
  const c = control();
  c.draw(0, false, 'missing');
  c.draw(300, true, 'set');
  // Carried over from the screen before.
  c.click(310, 1);
  c.down(400);
  c.click(420, 1);
  expect(c.act).not.toHaveBeenCalled();
  c.draw(600, false, 'missing');
  c.draw(700, true, 'set');
  c.down(720);
  c.click(740, 1);
  expect(c.act).toHaveBeenCalledOnce();
});

it('a tick that was not the only thing missing, or is no longer asked, makes a new wait', () => {
  for (const [before, after] of [[undefined, 'set'], ['missing', undefined]] as const) {
    const c = control();
    c.draw(0, false, before);
    c.draw(5000, true, after);
    c.down(5100);
    c.click(5120, 1);
    expect(c.act).not.toHaveBeenCalled();
  }
});

it('keyboard and screen reader: nothing within the time, then a click without a pointer takes', () => {
  const c = control();
  c.draw(0);
  c.click(400, 0);
  expect(c.act).not.toHaveBeenCalled();
  c.click(500, 0);
  expect(c.act).toHaveBeenCalledOnce();
});

it('a held Enter or Space never clicks; a fresh one may, and other keys are left alone', () => {
  const c = control();
  c.draw(0);
  for (const key of ['Enter', ' ']) {
    expect(c.key(2000, key, true).preventDefault).toHaveBeenCalledOnce();
    expect(c.key(2100, key, false).preventDefault).not.toHaveBeenCalled();
  }
  expect(c.key(2200, 'Tab', true).preventDefault).not.toHaveBeenCalled();
});

it('the tick: a press on its words reaches the box as a second click of the same press', () => {
  const c = control('LABEL');
  const box = { tagName: 'INPUT' };
  c.draw(0);
  c.down(600);
  expect(c.click(650, 1).preventDefault).not.toHaveBeenCalled();
  expect(c.click(650, 1, { target: box }).preventDefault).not.toHaveBeenCalled();
  // That was the end of the press.
  expect(c.click(700, 1, { target: box }).preventDefault).toHaveBeenCalledOnce();
});

it('counts from the frame that shows the control, when that is later', () => {
  const frames: (() => void)[] = [];
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f));
  try {
    const c = control();
    c.draw(0);
    c.down(290);
    c.draw(300);
    frames.forEach((f) => f());
    c.down(600);
    c.click(620, 1);
    expect(c.act).not.toHaveBeenCalled();
    c.down(800);
    c.click(820, 1);
    expect(c.act).toHaveBeenCalledOnce();
  } finally { vi.unstubAllGlobals(); }
});

it('a programmatic click with no event acts', () => {
  const c = control();
  c.draw(0);
  pressGuard(true, c.act).onClick();
  expect(c.act).toHaveBeenCalledOnce();
});

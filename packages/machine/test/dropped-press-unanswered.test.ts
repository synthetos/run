/** A change that was written but not answered may not have reached the board: it is done only when the read-back shows it. */
import { expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { answers, connected, motionLines } from './motionHarness.ts';
import { LOST_MS, boardIn, gcode, loseOne } from './droppedPressHarness.ts';
import type { Driver } from './sessionDriver.ts';

const NOT_VERIFIED = { kind: 'failed', unverified: true, text: 'Position not verified.' };
const point = (token: string, x: number, y = 0): string => `{"r":{"${token}":{"x":${x},"y":${y},"z":0,"a":0,"b":0,"c":0}},"f":[3,0,10]}`;
const GROUPS = Object.fromEntries(['g54', 'g55', 'g56', 'g57', 'g58', 'g59'].map((g) => [g, point(g, 0)]));

const zero = { intent: 'setWorkZero', axes: ['x', 'y'] } as const;
const temp = { intent: 'tempOffset', axes: ['x'] } as const;
const clear = { intent: 'tempOffset', clear: true } as const;
const g55 = { intent: 'selectCoordSystem', system: 2 } as const;
const machine = { intent: 'setMachinePosition', axes: ['x', 'y', 'z'] } as const;

/** Writes `press`, lets its answer time out, and answers every read after it from `board`. */
function unansweredThen(press: SessionIntent, board: Record<string, string>): Driver {
  const d = connected();
  expect(d.intent(press)).toEqual({ allowed: true });
  expect(d.state.writing?.purpose).toBe('motion');
  d.written();
  d.fire('answer');
  for (let i = 0; i < 20 && (d.state.motion !== null || d.state.notices.change?.kind === 'pending'); i++) {
    d.answer(answers({ ...GROUPS, ...board }));
    if (d.state.motion !== null) d.fire('motion');
  }
  expect(d.state.motion).toBeNull();
  expect(motionLines(d)).toHaveLength(1); // never written twice
  return d;
}

it.each<[string, SessionIntent, Record<string, string>]>([
  ['Set zero, X still at 1.5', zero, { pos: point('pos', 1.5) }],
  ['Set zero, only one of two axes at 0', zero, { pos: point('pos', 0, 3) }],
  ['a temporary offset, X still at 1.5', temp, { pos: point('pos', 1.5) }],
  ['clear the temporary offset, still there', clear, { g92: point('g92', 0, 2) }],
  ['Set machine position: no read shows it', machine, { pos: point('pos', 0), mpo: point('mpo', 0) }],
])('not answered and not shown: %s', (_, press, board) => {
  const d = unansweredThen(press, board);
  expect(d.state.notices.change).toMatchObject(NOT_VERIFIED);
  expect(d.state.notices.change?.workZero).toBeUndefined();
  expect(d.state.notices.position?.by).not.toBe('hand');
});

it('a selection the board did not take names its system; one that is not read back does not', () => {
  const still = unansweredThen(g55, { coor: '{"r":{"coor":1},"f":[3,0,10]}' });
  expect(still.state.notices.change).toMatchObject({ ...NOT_VERIFIED, text: 'G55 was not selected. Press again.' });
  const unread = unansweredThen(g55, { coor: '{"r":{"coor":null},"f":[3,100,10]}' });
  expect(unread.state.notices.change).toMatchObject(NOT_VERIFIED);
});

it.each<[string, SessionIntent, Record<string, string>]>([
  ['Set zero', zero, { pos: point('pos', 0) }],
  ['a temporary offset', temp, { pos: point('pos', 0, 7) }],
  ['clear the temporary offset', clear, { g92: point('g92', 0) }],
  ['another coordinate system', g55, { coor: '{"r":{"coor":2},"f":[3,0,10]}' }],
])('not answered, but the read-back shows it: %s is done', (_, press, board) => {
  expect(unansweredThen(press, board).state.notices.change?.kind).toBe('done');
});

it('Set zero that never reached the board, away from the old zero: not called done, and the next press works', async () => {
  const h = await boardIn('');
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 5, feed: 600 })).toEqual({ allowed: true });
  await h.run(5000);
  loseOne(h, (line) => line.startsWith('G10 L20'));
  expect(h.session.request({ intent: 'setWorkZero', axes: ['x'] })).toEqual({ allowed: true });
  await h.run(LOST_MS + 5000);
  expect(h.session.state.notices.change).toMatchObject(NOT_VERIFIED);
  const from = gcode(h).length;
  expect(h.session.request({ intent: 'setWorkZero', axes: ['x'] })).toEqual({ allowed: true });
  await h.run(3000);
  expect(gcode(h).slice(from)).toEqual(['G10 L20 P1 X0']);
  expect(h.session.state.notices.change?.kind).toBe('done');
});

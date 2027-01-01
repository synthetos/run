/**
 * A press line held back at the moment it would be written (the link went stale, or the state changed since it was
 * queued) ends its press like any other dropped line. And a press whose own last line got no answer is never called done.
 */
import { expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { runUntil } from './jobHarness.ts';
import { answers, connected, motionLines, req } from './motionHarness.ts';
import { boardIn, expectLostMove, gcode, loseOne } from './droppedPressHarness.ts';
import type { Driver } from './sessionDriver.ts';

const HELD_BACK = 'Not sent: stopped before the move started.';
const STOPPED = 'Stopped before the move finished.';
const NOT_VERIFIED = 'Position not verified.';
const toZero = { intent: 'goToZero', axes: ['x', 'y'], safeZ: 5 } as const;
const typed = { intent: 'typedMove', line: 'G1 X5 F600' } as const;
const step = { intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 } as const;

const point = (token: string): string => `{"r":{"${token}":{"x":0,"y":0,"z":0,"a":0,"b":0,"c":0}},"f":[3,0,10]}`;
const axis = (token: string): string => `{"r":{"${token}":{"am":1,"vm":1500,"fr":1500,"tn":0,"tm":100,"jm":100,"sn":0,"sx":0}},"f":[3,0,10]}`;
/** The modes a typed move reads: G17, G61, G94 and the other defaults are all 0. */
const zeroOf = (token: string): string => `{"r":{"${token}":0},"f":[3,0,10]}`;
const ALL: Readonly<Record<string, string>> = new Proxy(answers(Object.fromEntries([
  ...['g54', 'g55', 'g56', 'g57', 'g58', 'g59'].map((g) => [g, point(g)]),
  ...['x', 'y', 'z', 'a', 'b', 'c'].map((a) => [a, axis(a)]),
])), { get: (known, token: string) => known[token] ?? zeroOf(token) });

/** The write gate holds back the line being written. */
function holdBack(d: Driver): void {
  d.feed({ type: 'lineDropped', epoch: d.state.epoch, seq: d.state.writing!.seq, at: d.at });
}

/** Answers everything, with the timers of a motion, until nothing is left to do. */
function settle(d: Driver): void {
  for (let i = 0; i < 20; i++) {
    d.answer(ALL);
    if (d.state.motion !== null) d.fire('motion');
  }
}

/** Runs until the next G-code line is the one being written. */
function toLine(d: Driver, nth: number): void {
  for (let i = 0; i < 20 && motionLines(d).length < nth; i++) {
    d.answer(ALL, (token) => token === 'gc' && motionLines(d).length === nth);
    if (motionLines(d).length < nth) d.fire('motion');
  }
  expect(d.state.writing?.purpose).toBe('motion');
}

it.each<[string, SessionIntent, 'motion' | 'change' | 'typed']>([
  ['Go to zero', toZero, 'motion'],
  ['a jog step', step, 'motion'],
  ['a typed move', typed, 'typed'],
  ['Set zero', { intent: 'setWorkZero', axes: ['x'] }, 'change'],
  ['Set machine position', { intent: 'setMachinePosition', axes: ['x', 'y', 'z'] }, 'change'],
  ['a temporary offset', { intent: 'tempOffset', axes: ['x'] }, 'change'],
  ['clear the temporary offset', { intent: 'tempOffset', clear: true }, 'change'],
  ['another coordinate system', { intent: 'selectCoordSystem', system: 2 }, 'change'],
  ['Spindle on', { intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 800 }, 'motion'],
  ['Mist on', { intent: 'spindleOn', output: 'mist' }, 'motion'],
])('%s with its first line held back: nothing of it follows, and it says so', (_, press, notice) => {
  const d = connected();
  expect(d.intent(press)).toEqual({ allowed: true });
  toLine(d, 1);
  holdBack(d);
  settle(d);
  expect(motionLines(d)).toHaveLength(1);
  expect(d.state.notices[notice]).toMatchObject({ kind: 'refused', text: notice === 'change' || press.intent === 'spindleOn' ? 'Not sent.' : HELD_BACK });
  expect(d.state.motion).toBeNull();
  expect(d.state.live.manualDirection).toBeUndefined();
  expect(d.intent(press)).toEqual({ allowed: true });
});

it('held back because the link went stale: the board did not answer', () => {
  const d = connected();
  d.intent(toZero);
  toLine(d, 1);
  d.state = { ...d.state, overlays: ['STALE'] };
  holdBack(d);
  expect(d.state.notices.motion).toMatchObject({ kind: 'refused', text: 'Not sent: the board did not answer the check reads in time.' });
});

it('Go to zero with its raise held back: the move to zero does not follow, only the closing line', () => {
  const d = connected();
  d.intent(toZero);
  toLine(d, 2);
  holdBack(d);
  settle(d);
  expect(motionLines(d)).toEqual(['G90 G21', expect.stringMatching(/^G53 G0 Z/), 'G90']);
  expect(d.state.notices.motion).toMatchObject({ kind: 'refused', text: STOPPED });
  expect(d.state.motion).toBeNull();
});

it('a Spindle off waiting behind a held back line stays and goes out', () => {
  const d = connected();
  d.intent({ intent: 'spindleOn', output: 'mist' });
  toLine(d, 1);
  req(d, { intent: 'spindleOffNow' });
  holdBack(d);
  settle(d);
  expect(motionLines(d)).toEqual(['M7', 'M5', 'M9']);
});

it('the M5 of a full stop held back: the stop ends and does not say the outputs are off', () => {
  const d = connected();
  d.intent({ intent: 'stopJob' });
  toLine(d, 1);
  expect(d.state.writing?.line).toBe('M5');
  holdBack(d);
  settle(d);
  expect(motionLines(d)).toEqual(['M5', 'M9', 'G90']);
  expect(d.state.notices.motion?.text).toMatch(/may still be on/);
  expect(d.state.motion).toBeNull();
});

it('a typed line held back by a Pause is counted back, so Resume queues it again', () => {
  const d = connected();
  d.intent(typed);
  toLine(d, 1);
  d.intent({ intent: 'feedhold' });
  holdBack(d);
  expect(d.state.motion).toMatchObject({ reason: 'pause', refusal: null, typed: { next: 0 } });
});

it('a read held back or unanswered during a Pause ends nothing', () => {
  const d = connected();
  d.intent(toZero);
  toLine(d, 1);
  d.written();
  d.intent({ intent: 'feedhold' });
  d.line(ALL.gc as string);
  if (d.state.writing === null) d.fire('motion');
  expect(d.state.writing?.line).toBeUndefined(); // a read
  holdBack(d);
  expect(d.state.motion).toMatchObject({ reason: 'pause', refusal: null });
  if (d.state.writing === null) d.fire('motion');
  expect(d.state.writing?.line).toBeUndefined();
  d.written();
  d.fire('answer');
  expect(d.state.motion).toMatchObject({ reason: 'pause', refusal: null });
});

it('Go to zero held back by a Pause: it is not called finished', () => {
  const d = connected();
  d.intent(toZero);
  toLine(d, 1);
  d.intent({ intent: 'feedhold' });
  holdBack(d);
  expect(d.state.motion).toMatchObject({ reason: 'pause', refusal: STOPPED });
});

it('Set zero held back by a Pause: it was not sent', () => {
  const d = connected();
  d.intent({ intent: 'setWorkZero', axes: ['x'] });
  toLine(d, 1);
  d.intent({ intent: 'feedhold' });
  holdBack(d);
  expect(d.state.motion).toMatchObject({ op: 'change', refusal: 'Not sent.' });
});

it.each<[string, SessionIntent, string, 'motion' | 'typed']>([
  ['Go to zero', toZero, 'G90 G0 X0 Y0', 'motion'],
  ['a typed move', typed, 'G1 X5 F600', 'typed'],
  ['a jog step', step, 'G21 G91 G1 X1 F600', 'motion'],
])('%s whose last line gets no answer: it ends, and is not called done', async (_, press, last, notice) => {
  const h = await boardIn('');
  const state = loseOne(h, (line) => line === last);
  expect(h.session.request(press)).toEqual({ allowed: true });
  await h.run(20_000);
  expect(state.lost, gcode(h).join(' | ')).toBe(true);
  expect(gcode(h).filter((line) => line === last)).toHaveLength(1);
  if (notice === 'typed') expect(h.session.state.notices.typed).toMatchObject({ kind: 'refused', text: NOT_VERIFIED });
  expect(h.session.snapshot.live.positionWarning).toBe(NOT_VERIFIED);
  expect(h.session.state.live.xyzAt).toBeUndefined();
  expect(gcode(h).slice(gcode(h).indexOf(last) + 1)).toEqual(notice === 'typed' ? [] : ['G90']);
  expectLostMove(h);
});

it('a held jog whose third piece gets no answer: it stops there with the button still down', async () => {
  const h = await boardIn('', { __layout: 10002, xsn: 1, xsv: 1500, xtm: 100, ysn: 1, ysv: 1500, ytm: 100, zsx: 1, zsv: 1500, ztm: 60 });
  h.session.read(['x', 'y', 'z']);
  await h.run(1000);
  const pieces = () => gcode(h).filter((line) => line.includes('G91 G1'));
  const state = loseOne(h, (line) => line.includes('G91 G1') && pieces().length === 3); // itself counted
  const button = { owner: 'workspace', holdId: 'h' } as const;
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: null, feed: 600, ...button })).toEqual({ allowed: true });
  for (let i = 0; i < 100; i++) {
    await h.run(100);
    h.session.request({ intent: 'jog', renew: true, ...button });
  }
  expect(state.lost).toBe(true);
  expect(pieces()).toHaveLength(3);
  expect(h.session.snapshot.live.positionWarning).toBe(STOPPED);
  h.session.request({ intent: 'feedhold', release: true });
  await h.run(5000);
  expect(pieces()).toHaveLength(3);
  expectLostMove(h);
});

it('a typed move with one of its pieces unanswered: no later piece follows', async () => {
  const h = await boardIn('');
  const pieces = () => gcode(h).filter((line) => line.includes('X'));
  const state = loseOne(h, (line) => line.includes('X') && pieces().length >= 1);
  expect(h.session.request({ intent: 'typedMove', line: 'G1 X40 F600' })).toEqual({ allowed: true });
  expect(await runUntil(h, () => state.lost, 10_000, 1)).toBe(true);
  const sent = pieces().length;
  await h.run(20_000);
  expect(pieces()).toHaveLength(sent);
  expect(h.session.state.notices.typed).toMatchObject({ kind: 'refused', text: STOPPED });
  expectLostMove(h);
});

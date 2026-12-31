/**
 * A press owns all its lines and later steps. When one of them is dropped before it is written (the board did not
 * answer the read ahead of it), the press ends there: nothing more of it goes out, and it is never called done.
 */
import { expect, it } from 'vitest';
import { LOST_MS, boardIn, expectIdle, gcode, loseOne, lostRead } from './droppedPressHarness.ts';

const NOT_SENT = 'Not sent: the board did not answer the check reads in time.';
const STOPPED = 'Stopped before the move finished.';
const toZero = { intent: 'goToZero', axes: ['x', 'y'], safeZ: 5 } as const;
const MODES = ['', 'G91', 'G20', 'G20 G91'] as const;
const CHANGES = [
  ['Set zero', { intent: 'setWorkZero', axes: ['x', 'y', 'z'] }, /^G10 L20/],
  ['Set machine position', { intent: 'setMachinePosition', axes: ['x', 'y', 'z'] }, /^G28\.3/],
  ['a temporary offset', { intent: 'tempOffset', axes: ['x'] }, /^G92/],
  ['clear the temporary offset', { intent: 'tempOffset', clear: true }, /^G92\.1/],
  ['another coordinate system', { intent: 'selectCoordSystem', system: 2 }, /^G55/],
] as const;

it.each(MODES)('Go to zero with the read before it lost, board in "%s": no line of it is written', async (modes) => {
  const h = await boardIn(modes);
  await lostRead(h);
  expect(h.session.request(toZero)).toEqual({ allowed: true });
  await h.run(15_000);
  expect(gcode(h)).toEqual([]);
  expect(h.session.state.notices.motion).toMatchObject({ kind: 'refused', text: NOT_SENT });
  expectIdle(h);
  expect(h.session.request(toZero)).toEqual({ allowed: true });
  await h.run(15_000);
  expect(gcode(h).slice(0, 3)).toEqual(['G90 G21', expect.stringMatching(/^G53 G0 Z/), 'G90 G0 X0 Y0']);
  expectIdle(h);
});

it.each(MODES)('Go to zero whose own G90 G21 gets no answer, board in "%s": no move follows it', async (modes) => {
  const h = await boardIn(modes);
  loseOne(h, (line) => line === 'G90 G21');
  expect(h.session.request(toZero)).toEqual({ allowed: true });
  await h.run(15_000);
  // Only the closing line, which puts the board's units back and leaves it in absolute distance (SAFETY §4.5b).
  expect(gcode(h)).toEqual(['G90 G21', modes.includes('G20') ? 'G90 G20' : 'G90']);
  expect(h.session.state.notices.motion).toMatchObject({ kind: 'refused', text: STOPPED });
  expectIdle(h);
});

it('Go to zero whose raise gets no answer: the move to X0 Y0 does not follow, only the closing line', async () => {
  const h = await boardIn('');
  loseOne(h, (line) => line.startsWith('G53 G0 Z'));
  expect(h.session.request(toZero)).toEqual({ allowed: true });
  await h.run(20_000);
  expect(gcode(h)).toEqual(['G90 G21', expect.stringMatching(/^G53 G0 Z/), 'G90']);
  expect(h.session.state.notices.motion).toMatchObject({ kind: 'refused', text: STOPPED });
  expectIdle(h);
});

it.each(CHANGES)('%s with the read before it lost: not written, not called done, and the next press works', async (_, press, line) => {
  const h = await boardIn('');
  await lostRead(h);
  expect(h.session.request(press)).toEqual({ allowed: true });
  await h.run(LOST_MS);
  expect(h.session.state.notices.change).toMatchObject({ kind: 'refused', text: 'Not sent: the board did not answer in time.' });
  await h.run(10_000);
  expect(gcode(h)).toEqual([]);
  expect(h.session.state.notices.change?.kind).toBe('refused');
  expectIdle(h);
  expect(h.session.request(press)).toEqual({ allowed: true });
  await h.run(5000);
  expect(gcode(h)).toEqual([expect.stringMatching(line)]);
  expect(h.session.state.notices.change?.kind).toBe('done');
});

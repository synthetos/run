/**
 * A press that waits behind a lost read, and then is not sent: while it waits nothing moves, so the snapshot says it
 * waits and the last numbers stay known as old ones; then its notice is marked, and goes with the next press.
 */
import { expect, it } from 'vitest';
import { droView } from '../src/index.ts';
import { LOST_MS, boardIn, expectIdle, gcode, loseOne, lostRead } from './droppedPressHarness.ts';
import { jobHarness, runUntil, start } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const NO_ANSWER = 'Not sent: the board did not answer in time.';
const NO_READS = 'Not sent: the board did not answer the check reads in time.';
const SWITCHES = { __layout: 10002, xsn: 1, xsv: 1500, xtm: 100, ysn: 1, ysv: 1500, ytm: 100, zsx: 1, zsv: 1500, ztm: 60 };
const setZero = { intent: 'setWorkZero', axes: ['x'] } as const;
const PRESSES = [
  ['Set zero', setZero, 'change', NO_ANSWER],
  ['Home', { intent: 'home', axes: ['x', 'y', 'z'] }, 'change', NO_ANSWER],
  ['Go to zero', { intent: 'goToZero', axes: ['x', 'y'], safeZ: 5 }, 'motion', NO_READS],
  ['a jog step', { intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 }, 'motion', NO_READS],
] as const;

async function board() {
  const h = await boardIn('', SWITCHES);
  h.session.read(['x', 'y', 'z']);
  await h.run(1000);
  return h;
}

it.each(PRESSES)('%s waits behind a lost read: it says it waits, then that it was not sent', async (_, press, notice, text) => {
  const h = await board();
  await lostRead(h);
  expect(h.session.request(press)).toEqual({ allowed: true });
  await h.run(500);
  expect(gcode(h)).toEqual([]);
  expect(h.session.snapshot.motion).toMatchObject({ waiting: true });
  await h.run(LOST_MS);
  expect(h.session.snapshot.notices[notice]).toMatchObject({ kind: 'refused', text, ...(notice === 'change' ? { unsent: true } : {}) });
  await h.run(10_000);
  expectIdle(h);
});

it.each([
  ['a jog step', PRESSES[3][1]],
  ['Mist on', { intent: 'spindleOn', output: 'mist' }],
  ['Spindle on', { intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 1000 }],
] as const)('the notice of a Set zero that was not sent goes with the next press: %s', async (_, next) => {
  const h = await board();
  await lostRead(h);
  h.session.request(setZero);
  await h.run(LOST_MS + 10_000);
  expect(h.session.snapshot.notices.change).toMatchObject({ unsent: true });
  expect(h.session.request(next)).toEqual({ allowed: true });
  expect(h.session.snapshot.notices.change).toBeUndefined();
});

it('any other result of a change stays when the next press starts', async () => {
  const h = await board();
  h.session.request(setZero);
  await h.run(5000);
  const done = h.session.snapshot.notices.change;
  expect(done).toMatchObject({ kind: 'done' });
  expect(h.session.request(PRESSES[3][1])).toEqual({ allowed: true });
  expect(h.session.snapshot.notices.change).toEqual(done);
});

it('a press on its way to the board no longer waits', async () => {
  const h = await board();
  expect(h.session.request(PRESSES[3][1])).toEqual({ allowed: true });
  expect(await runUntil(h, () => gcode(h).length > 0, 2000, 1)).toBe(true);
  expect(h.session.snapshot.motion).not.toHaveProperty('waiting');
});

it('while Set zero waits, the position is not known, and its last numbers are kept as old ones', async () => {
  const h = await board();
  const x = () => droView(h.session.snapshot, h.clock.now()).axes.find((a) => a.axis === 'x');
  const known = x();
  expect(known).toMatchObject({ machine: 0, work: 0 });
  expect(known).not.toHaveProperty('last');
  await lostRead(h);
  h.session.request(setZero);
  await h.run(500);
  expect(x()).toMatchObject({ machine: null, work: null, last: { machine: 0, work: 0 } });
  // Not sent: the position is read again at once, and nothing old is shown after that.
  expect(await runUntil(h, () => h.session.snapshot.motion === null, LOST_MS, 5)).toBe(true);
  expect(await runUntil(h, () => x()?.machine === 0, 500, 5)).toBe(true);
  expect(x()).not.toHaveProperty('last');
  // Sent: the old numbers are gone as soon as the line is out, before its answer.
  h.session.request(setZero);
  expect(await runUntil(h, () => gcode(h).length > 0, 2000, 1)).toBe(true);
  expect(h.session.snapshot.motion).not.toBeNull();
  expect(x()).toMatchObject({ machine: null, work: null });
  expect(x()).not.toHaveProperty('last');
});

it('numbers that were not known before the press do not come back while it waits (NS-2)', async () => {
  const h = await board();
  const x = () => droView(h.session.snapshot, h.clock.now()).axes.find((a) => a.axis === 'x');
  const position = loseOne(h, (line) => line === '{"mpo":null}');
  expect(h.session.request({ intent: 'selectCoordSystem', system: 2 })).toEqual({ allowed: true });
  expect(await runUntil(h, () => position.lost && h.session.snapshot.motion === null, 5000, 5)).toBe(true);
  expect(x()).toMatchObject({ machine: null, work: null });
  expect(h.session.request(setZero)).toEqual({ allowed: true });
  expect(h.session.snapshot.motion).toMatchObject({ waiting: true });
  expect(x()).toMatchObject({ machine: null, work: null });
  expect(x()).not.toHaveProperty('last');
});

it.each([
  ['Spindle off', { intent: 'spindleOffNow' }],
  ['Stop job', { intent: 'stopJob' }],
  ['Pause', { intent: 'feedhold' }],
] as const)('the notice of a Set zero that was not sent goes when %s is pressed (NS-1)', async (_, press) => {
  const h = await board();
  await lostRead(h);
  h.session.request(setZero);
  await h.run(LOST_MS + 10_000);
  expect(h.session.snapshot.notices.change).toMatchObject({ unsent: true });
  // Letting go of a jog button is no press.
  h.session.request({ intent: 'feedhold', release: true });
  expect(h.session.snapshot.notices.change).toMatchObject({ unsent: true });
  expect(h.session.request(press)).toEqual({ allowed: true });
  expect(h.session.snapshot.notices.change).toBeUndefined();
  await h.run(10_000);
  expect(h.session.snapshot.notices.change).toBeUndefined();
});

const STOPS = [['Spindle off', { intent: 'spindleOffNow' }], ['Stop job', { intent: 'stopJob' }], ['Pause', { intent: 'feedhold' }]] as const;
const LATER = [
  ['Go to zero', PRESSES[2][1], 'motion'],
  ['a jog step', PRESSES[3][1], 'motion'],
  ['Mist on', { intent: 'spindleOn', output: 'mist' }, 'motion'],
  ['a typed line', { intent: 'typedMove', line: 'G1 X1 F100', travel: null, lowZ: null }, 'typed'],
] as const;
/** Every "Not sent" the session still says. */
const notSent = (h: Harness) => Object.values(h.session.snapshot.notices).filter((n) => String((n as { text?: string } | undefined)?.text).startsWith('Not sent'));

it.each(LATER.flatMap(([name, press, notice]) => STOPS.map(([stop, next]) => ({ name, stop, press, notice, next }))))(
  'the notice of $name that was not sent goes when $stop is pressed at rest (NS-5)', async ({ press, notice, next }) => {
    const h = await board();
    await lostRead(h);
    expect(h.session.request(press)).toEqual({ allowed: true });
    await h.run(LOST_MS + 10_000);
    expect(h.session.snapshot.notices[notice]).toMatchObject({ kind: 'refused', unsent: true });
    h.session.request({ intent: 'feedhold', release: true });
    expect(notSent(h)).toHaveLength(1);
    expect(h.session.request(next)).toEqual({ allowed: true });
    expect(notSent(h)).toEqual([]);
    await h.run(10_000);
    expect(notSent(h)).toEqual([]);
  });

it('the notice of a typed line whose checks were answered, but which a lost read then held back, goes too (NS-7)', async () => {
  const h = await board();
  loseOne(h, (line) => line === '{"sys":null}');
  expect(h.session.request(LATER[3][1])).toEqual({ allowed: true });
  expect(h.session.read(['sys'])).toEqual({ allowed: true });
  await h.run(LOST_MS + 10_000);
  expect(gcode(h)).toEqual([]);
  expect(h.session.snapshot.notices.typed).toMatchObject({ kind: 'refused', unsent: true, text: NO_READS });
  expect(h.session.request(STOPS[2][1])).toEqual({ allowed: true });
  expect(notSent(h)).toEqual([]);
});

it('a typed line that ran keeps its word when Spindle off is pressed', async () => {
  const h = await board();
  expect(h.session.request(LATER[3][1])).toEqual({ allowed: true });
  await h.run(10_000);
  const done = h.session.snapshot.notices.typed;
  expect(done).toMatchObject({ kind: 'done' });
  expect(h.session.request(STOPS[0][1])).toEqual({ allowed: true });
  expect(h.session.snapshot.notices.typed).toEqual(done);
});

/**
 * At a tool change with the spindle on before it: Z was zeroed once, and the second Zero Z was not sent. With a file of
 * over 1024 characters, Resume checks the rest of it first and decides after that.
 */
async function secondZeroNotSent(long: boolean): Promise<Harness> {
  const h = await jobHarness({ rxm: 1 });
  await start(h, `G21 G90\nM3 S1000\nG1 X2 F600\nT1 M6\n${'G1 X3\nG1 X4\n'.repeat(long ? 200 : 2)}M30`);
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'toolChange')).toBe(true);
  await h.run(2000);
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(5000);
  await lostRead(h);
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(LOST_MS + 10_000);
  expect(h.session.snapshot.notices.change).toMatchObject({ unsent: true, text: NO_ANSWER });
  return h;
}

it.each([['short', false], ['long', true]] as const)('a refused Resume leaves the notice, one that goes on takes it away: a %s file (NS-6, NS-7)', async (_, long) => {
  const h = await secondZeroNotSent(long);
  const resume = async (more: object) => {
    const answer = h.session.resumeChecked({ intent: 'resume', ...more });
    const atOnce = notSent(h).length;
    await h.run(3000);
    return { atOnce, answer: await answer };
  };
  // Not confirmed that the spindle starts again.
  expect(await resume({})).toMatchObject({ atOnce: 1, answer: { allowed: false } });
  expect(notSent(h)).toHaveLength(1);
  expect(await resume({ spindleRestart: true })).toEqual({ atOnce: long ? 1 : 0, answer: { allowed: true } });
  expect(notSent(h)).toEqual([]);
});

it.each([
  ['Stop job', { intent: 'stopJob' }],
  ['Resume', { intent: 'resume' }],
] as const)('at a tool change, the notice of a zero that was not sent goes with %s (NS-4)', async (_, press) => {
  const h = await jobHarness({ rxm: 1 });
  await start(h, 'G21 G90\nG1 X2 F600\nT1 M6\nG1 X3\nM30');
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'toolChange')).toBe(true);
  await h.run(2000);
  await lostRead(h);
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(LOST_MS + 10_000);
  expect(h.session.snapshot.notices.change).toMatchObject({ unsent: true, text: NO_ANSWER });
  expect(press.intent === 'resume' ? await h.session.resumeChecked(press) : h.session.request(press)).toEqual({ allowed: true });
  expect(notSent(h)).toEqual([]);
  await h.run(10_000);
  expect(notSent(h)).toEqual([]);
});

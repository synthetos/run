/** T-S147, part 3: the last check before the lift. One missing or old fact, and Z stays where it is. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { LiftChance, SessionState } from '../src/index.ts';
import type { ReadValue } from '../src/session/readTypes.ts';
import { LIFT_TOKENS, liftCheck } from '../src/session/stopLift/check.ts';
import { liftTarget } from '../src/session/stopLift/target.ts';
import { runUntil, start, zigzag } from './jobHarness.ts';
import { LiftDriver, liftBoard } from './liftHarness.ts';

const SINCE = 500_000;
const NO = { kind: 'unavailable' };
let stopped: SessionState;

/** A real stop of a real file. The values the lift reads are then put in, as read 1 ms after the last closing answer. */
beforeAll(async () => {
  const h = await liftBoard();
  await start(h, zigzag(60));
  await runUntil(h, () => h.session.state.job?.phase === 'running');
  await h.run(500);
  h.session.stopJob('page');
  let last = h.session.state;
  await runUntil(h, () => {
    if (h.session.state.base !== 'STOPPING_JOB') return true;
    last = h.session.state;
    return false;
  });
  expect(last.job?.lift?.state).toBe('open');
  const z = last.values['z']!;
  const mpo = { x: 3, y: 1, z: -2, a: 0, b: 0, c: 0 };
  const values: Record<string, ReadValue> = { ...last.values };
  const answers = { mpo, hom: { x: 0, y: 0, z: 1, a: 0, e: 0 }, home: 1, z: z.value, unit: 1, dist: 0, spe: 0, spc: 0, sps: 0, cof: 0, com: 0 };
  for (const [token, value] of Object.entries(answers)) values[token] = { value, status: 0, at: SINCE + 1 };
  const live = { ...last.live, mpo, home: 1, stat: 3, hold: 0, vel: 0, qr: 32, spe: 0, spc: 0, sps: 0, cof: 0, com: 0 };
  stopped = { ...last, values, live, dwellWait: null, queue: [], expected: [], writing: null };
}, 30_000);

const check = (s: SessionState, rests = 2) => liftCheck(s, SINCE, rests);
const live = (patch: Partial<SessionState['live']>): SessionState => ({ ...stopped, live: { ...stopped.live, ...patch } });
const value = (token: string, patch: Partial<ReadValue>): SessionState => ({ ...stopped, values: { ...stopped.values, [token]: { ...(stopped.values[token] as ReadValue), ...patch } } });
const fields = (token: string, patch: Record<string, unknown>): SessionState => value(token, { value: { ...(stopped.values[token]!.value as object), ...patch } as never });
const at = (z: number): SessionState => ({ ...fields('mpo', { z }), live: { ...stopped.live, mpo: { ...stopped.live.mpo, z } } });
/** The same board, printing in inches, with this top of Z travel. */
const inInches = (tm: number): SessionState => {
  const inch = value('unit', { value: 0 });
  const z = stopped.values['z']!;
  return { ...inch, values: { ...inch.values, z: { ...z, value: { ...(z.value as object), tn: -0.787, tm, vm: 100 } } } };
};

describe('with everything known', () => {
  it('one line, straight up to the height of the run', () => {
    expect(check(stopped)).toEqual({ kind: 'lift', line: 'G53 G0 Z4', target: 4, ms: (6 / 800) * 60_000, before: { x: 3, y: 1, z: -2, a: 0, b: 0, c: 0 } });
  });

  it('nothing to do at the height or above it, within 0.01 mm', () => {
    for (const z of [3.99, 4, 4.5]) expect(check(at(z))).toEqual({ kind: 'atHeight' });
    expect(check(at(3.98))).toMatchObject({ kind: 'lift' });
  });

  it('the same limits printed in inches', () => {
    expect(check(inInches(0.197))).toMatchObject({ kind: 'lift', ms: (6 / 2540) * 60_000 });
    expect(check(inInches(0.198))).toEqual(NO);
  });

  it('a job started while the board was in inches', () => {
    const open = stopped.job?.lift as Extract<LiftChance, { state: 'open' }>;
    const inches = liftTarget(inInches(0.197), 'automatic')!;
    expect(inches.travel.max).toBeCloseTo(5.0038, 4);
    expect(check({ ...stopped, job: { ...stopped.job!, lift: { ...open, bound: { ...open.bound, ...inches } } } })).toMatchObject({ kind: 'lift', line: 'G53 G0 Z4.003' });
  });
});

it('Z stays put when a motor may not be where its position says', () => {
  expect(check({ ...stopped, positionCount: { ...stopped.positionCount, inhibited: ['y'] } })).toEqual(NO);
});

describe('Z stays put', () => {
  it.each(LIFT_TOKENS)('when %s is missing, refused or older than the last closing answer', (token) => {
    const { [token]: _gone, ...values } = stopped.values;
    expect(check({ ...stopped, values })).toEqual(NO);
    expect(check(value(token, { status: 100 }))).toEqual(NO);
    expect(check(value(token, { at: SINCE }))).toEqual(NO);
  });

  it.each(['spe', 'spc', 'sps', 'cof', 'com'])('when %s is on, in the read or in a later report', (token) => {
    expect(check(value(token, { value: 1 }))).toEqual(NO);
    expect(check(live({ [token]: 1 }))).toEqual(NO);
  });

  it('before two polls at rest', () => {
    expect(check(stopped, 1)).toEqual(NO);
  });

  it.each<[string, Partial<SessionState['live']>]>([
    ['the board runs', { stat: 5 }],
    ['a hold is on', { hold: 4 }],
    ['it moves', { vel: 1 }],
    ['moves are waiting', { qr: 31 }],
    ['the board is not homed', { home: 0 }],
  ])('when a later report says %s', (_name, patch) => {
    expect(check(live(patch))).toEqual(NO);
  });

  it('while a line waits or an answer is owed', () => {
    const line = { token: 'gc', purpose: 'motion' as const, intent: 'jog' as const, line: 'G0 X1' };
    const owed = { token: 'gc', purpose: 'job' as const, index: 3, late: true };
    expect(check({ ...stopped, queue: [line] })).toEqual(NO);
    expect(check({ ...stopped, expected: [owed] })).toEqual(NO);
    expect(check({ ...stopped, writing: { token: 'stat', purpose: 'request', seq: 1 } })).toEqual(NO);
  });

  it('during a dwell', () => {
    expect(check({ ...stopped, dwellWait: { durationMs: 1000, until: null } })).toEqual(NO);
  });

  it('when Z was not homed on its switch here, or is no longer homed', () => {
    expect(check({ ...stopped, notices: { ...stopped.notices, homedAxes: [] } })).toEqual(NO);
    expect(check(fields('hom', { z: 0 }))).toEqual(NO);
  });

  it('when Z does not home on the switch at its top', () => {
    for (const patch of [{ sn: 1, sx: 0 }, { sn: 1 }, { sx: 0 }, { sx: 2 }]) expect(check(fields('z', patch)), JSON.stringify(patch)).toEqual(NO);
  });

  it('when the board says it is not homed, whatever was reported before', () => {
    expect(check(value('home', { value: 0 }))).toEqual(NO);
  });

  it('when a limit differs by more than its printing, in millimetres 0.002', () => {
    expect(check(fields('z', { tm: 5.0015 }))).toMatchObject({ kind: 'lift' });
    expect(check(fields('z', { tm: 5.003 }))).toEqual(NO);
  });

  it('when a limit has changed or is off', () => {
    for (const patch of [{ tm: 5.1 }, { tm: 4.9 }, { tn: -19 }, { tm: -1000000 }]) expect(check(fields('z', patch))).toEqual(NO);
  });

  it('when the Z axis is off, or not a plain linear axis', () => {
    for (const am of [0, 2]) expect(check(fields('z', { am }))).toEqual(NO);
  });

  it('when the speed of Z is not known', () => {
    for (const vm of [0, 'x']) expect(check(fields('z', { vm }))).toEqual(NO);
  });

  it('in G91', () => {
    expect(check(value('dist', { value: 1 }))).toEqual(NO);
  });

  it('when the position is no number, or a later report gives another one', () => {
    expect(check(fields('mpo', { z: 'x' }))).toEqual(NO);
    expect(check(value('mpo', { value: 3 }))).toEqual(NO);
    expect(check(value('mpo', { value: null }))).toEqual(NO);
    expect(check(live({ mpo: {} }))).toEqual(NO);
    expect(check(live({ mpo: { ...stopped.live.mpo, z: -2.02 } }))).toEqual(NO);
    expect(check(live({ mpo: { ...stopped.live.mpo, z: -2.005 } }))).toMatchObject({ kind: 'lift' });
  });

  it('under any overlay, or outside the stop', () => {
    expect(check({ ...stopped, overlays: ['FAULT'] })).toEqual(NO);
    expect(check({ ...stopped, base: 'IDLE_HOMED' })).toEqual(NO);
    expect(check({ ...stopped, job: null })).toEqual(NO);
  });

  it('when the chance is not open', () => {
    const closed = new LiftDriver(stopped).press({ intent: 'stopJob', origin: 'page' }).state;
    expect(closed.job?.lift?.state).toBe('closed');
    expect(check({ ...stopped, job: closed.job })).toEqual(NO);
    const bound = (stopped.job?.lift as Extract<LiftChance, { state: 'open' }>).bound;
    expect(check({ ...stopped, job: { ...stopped.job!, lift: { state: 'armed', bound } } })).toEqual(NO);
  });
});

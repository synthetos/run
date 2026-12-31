/** T-S147, part 1: which boards may lift Z after Stop job, and to which height. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { LiftBuild, SessionConfig, SessionState } from '../src/index.ts';
import { LIFT_BUILDS, liftBuild, liftWindowMs } from '../src/session/stopLift/eligibility.ts';
import { liftTarget } from '../src/session/stopLift/target.ts';
import { TEST_BUILD, liftBoard } from './liftHarness.ts';

let homed: SessionState;
beforeAll(async () => {
  homed = (await liftBoard()).session.state;
}, 30_000);

const config = (...liftBuilds: LiftBuild[]) => ({ liftBuilds }) as unknown as SessionConfig;
const identity = (patch: Partial<NonNullable<SessionState['identity']>>): SessionState => ({ ...homed, identity: { ...(homed.identity as NonNullable<SessionState['identity']>), ...patch } });
const classified = (patch: Partial<NonNullable<SessionState['classification']>>): SessionState => ({ ...homed, classification: { ...(homed.classification as NonNullable<SessionState['classification']>), ...patch } });

describe('the boards that may lift', () => {
  it('none in the product', () => {
    expect(LIFT_BUILDS).toEqual([]);
    expect(liftBuild({} as SessionConfig, homed)).toBeNull();
  });

  it('a listed board and build', () => {
    expect(liftBuild(config({ ...TEST_BUILD, hv: 9 }, TEST_BUILD), homed)).toBe(TEST_BUILD);
  });

  it.each([
    ['other hardware', { hv: 9 }],
    ['another build', { fb: 450.1 }],
    ['another exact build', { fbs: 'abc' }],
  ])('not with %s in the list', (_name, other) => {
    expect(liftBuild(config({ ...TEST_BUILD, ...other }), homed)).toBeNull();
  });

  it('an exact build only as that build', () => {
    const entry = { ...TEST_BUILD, fbs: 'abc' };
    expect(liftBuild(config(entry), identity({ fbs: 'abc' }))).toBe(entry);
    expect(liftBuild(config(TEST_BUILD), identity({ fbs: 'abc' }))).toBeNull();
  });

  it('never below 450.09, even when listed', () => {
    expect(liftBuild(config({ ...TEST_BUILD, fb: 450.08 }), identity({ fb: 450.08 }))).toBeNull();
    expect(liftBuild(config({ ...TEST_BUILD, fb: 450.1 }), identity({ fb: 450.1 }))).not.toBeNull();
  });

  it('never without a measured time', () => {
    for (const worstMs of [0, -1, NaN, Infinity]) expect(liftBuild(config({ ...TEST_BUILD, worstMs }), homed)).toBeNull();
  });

  it('never read-only, of another dialect, or unknown', () => {
    expect(liftBuild(config(TEST_BUILD), classified({ mode: 'readOnly' }))).toBeNull();
    expect(liftBuild(config(TEST_BUILD), classified({ dialectId: 'tinyg-440' }))).toBeNull();
    expect(liftBuild(config(TEST_BUILD), { ...homed, classification: null })).toBeNull();
    expect(liftBuild(config(TEST_BUILD), { ...homed, identity: null })).toBeNull();
    expect(liftBuild(config(TEST_BUILD), identity({ id: ' ' }))).toBeNull();
  });

  it('for twice the worst time measured, at most 3 s', () => {
    expect(liftWindowMs(TEST_BUILD)).toBe(800);
    expect(liftWindowMs({ ...TEST_BUILD, worstMs: 1500 })).toBe(3000);
    expect(liftWindowMs({ ...TEST_BUILD, worstMs: 1501 })).toBe(3000);
  });
});

describe('the height', () => {
  const travel = { min: -20, max: 5 };
  const withZ = (fields: Record<string, number>): SessionState => {
    const z = homed.values['z']!;
    return { ...homed, values: { ...homed.values, z: { ...z, value: { ...(z.value as object), ...fields } } } };
  };

  it('Automatic: 1 mm below the top of Z travel, to three decimals, never less than 1 mm', () => {
    expect(liftTarget(homed, 'automatic')).toEqual({ target: 4, travel, slack: 0.001 });
    for (const [tm, target] of [[5.12345, 4.123], [5.0038, 4.003], [5.123, 4.123], [4.35, 3.35]] as const) expect(liftTarget(withZ({ tm }), 'automatic')?.target).toBe(target);
  });

  it('Custom: that machine Z, within the same limits', () => {
    expect(liftTarget(homed, { z: -2.5 })).toEqual({ target: -2.5, travel, slack: 0.001 });
    expect(liftTarget(homed, { z: 4 })?.target).toBe(4);
    expect(liftTarget(homed, { z: -20 })?.target).toBe(-20);
    for (const z of [4.001, -20.001, NaN, Infinity]) expect(liftTarget(homed, { z })).toBeNull();
  });

  it('none in a travel shorter than 1 mm', () => {
    expect(liftTarget(withZ({ tn: 4.5 }), 'automatic')).toBeNull();
  });

  it('none when a Z limit is off, equal or unread', () => {
    expect(liftTarget(withZ({ tm: -1000000 }), 'automatic')).toBeNull();
    expect(liftTarget(withZ({ tn: -1000000 }), 'automatic')).toBeNull();
    expect(liftTarget(withZ({ tn: 5 }), 'automatic')).toBeNull();
    const { z: _z, ...values } = homed.values;
    expect(liftTarget({ ...homed, values }, 'automatic')).toBeNull();
  });

  it('only when Z homes on the switch at its top', () => {
    expect(liftTarget(withZ({ sx: 3 }), 'automatic')?.target).toBe(4);
    // At the bottom, on both ends, on none, as a limit only.
    for (const fields of [{ sn: 1, sx: 0 }, { sn: 3, sx: 2 }, { sn: 1 }, { sx: 0 }, { sx: 2 }]) expect(liftTarget(withZ(fields), 'automatic'), JSON.stringify(fields)).toBeNull();
  });

  it('none when Z was not homed on its switch in this connection', () => {
    expect(liftTarget({ ...homed, notices: { ...homed.notices, homedAxes: ['x', 'y'] } }, 'automatic')).toBeNull();
    expect(liftTarget({ ...homed, live: { ...homed.live, home: 0 } }, 'automatic')).toBeNull();
  });
});

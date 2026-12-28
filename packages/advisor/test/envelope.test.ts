/** The §6.4 envelope, rule by rule. */
import { describe, expect, it } from 'vitest';
import {
  ENVELOPE,
  PROGRAMMED_STATE,
  decideOverride,
  forcedReason,
  superviseOverride,
  type EnvelopeDecision,
  type EnvelopeInput,
  type MachineCondition,
  type OverrideProposal,
  type OverrideState,
} from '../src/index.ts';
import { NOW, OK, input } from './envelopeFixture.ts';

const state = (scale: number, changedAt: number | null = null, lastDirection: OverrideState['lastDirection'] = null): OverrideState => ({ scale, changedAt, lastDirection });

function expectKind<K extends EnvelopeDecision['kind']>(d: EnvelopeDecision, kind: K): Extract<EnvelopeDecision, { kind: K }> {
  expect(d.kind, JSON.stringify(d)).toBe(kind);
  return d as Extract<EnvelopeDecision, { kind: K }>;
}

describe('rule 1: forced to 100 % (and Auto off)', () => {
  const cases: [Partial<MachineCondition>, string][] = [
    [{ hold: true }, 'hold'],
    [{ alarm: true }, 'alarm'],
    [{ fault: true }, 'fault'],
    [{ connected: false }, 'connection-lost'],
    [{ orphanedMotion: true }, 'orphaned-motion'],
    [{ toolChange: true }, 'tool-change'],
    [{ jobEnded: true }, 'job-end'],
    [{ pausePressed: true }, 'pause'],
    [{ stopPressed: true }, 'stop'],
  ];

  it.each(cases)('%j resets with reason %s, whatever the proposal or the state', (condition, reason) => {
    for (const proposal of [{ scale: 0.5 }, { scale: Number.NaN }, {}, { feed: 1e9 }] as OverrideProposal[]) {
      for (const s of [PROGRAMMED_STATE, state(0.6, NOW - 10, 'down')]) {
        const d = expectKind(decideOverride(input({ condition: { ...OK, ...condition }, state: s }), proposal), 'reset');
        expect(d).toMatchObject({ scale: 1, reason, dropToOff: true, state: { scale: 1, changedAt: NOW, lastDirection: null } });
        expect(d.message).toMatch(/100 %/);
      }
    }
  });

  it('resets even when the programmed values and limits are nonsense', () => {
    const d = decideOverride(input({ condition: { ...OK, hold: true }, programmed: { feed: Number.NaN, rpm: -1 }, limits: { spindleMinRpm: -5, spindleMaxRpm: 0 } }), { scale: 0.9 });
    expect(d).toMatchObject({ kind: 'reset', reason: 'hold' });
  });

  it('treats an unknown condition as present (fail safe)', () => {
    const odd = [undefined, null, 1, 'yes', {}] as unknown as boolean[];
    for (const v of odd) {
      for (const key of ['hold', 'alarm', 'fault', 'orphanedMotion', 'toolChange', 'jobEnded'] as const) {
        expect(forcedReason({ ...OK, [key]: v })).not.toBeNull();
      }
      expect(forcedReason({ ...OK, connected: v })).toBe('connection-lost');
    }
    for (const v of [null, 1, 'yes', true] as unknown as boolean[]) {
      expect(forcedReason({ ...OK, pausePressed: v })).toBe('pause');
      expect(forcedReason({ ...OK, stopPressed: v })).toBe('stop');
    }
    expect(forcedReason({ ...OK, pausePressed: false, stopPressed: false })).toBeNull();
    expect(forcedReason(OK)).toBeNull();
    expect(forcedReason(null as unknown as MachineCondition)).toBe('connection-lost');
    expect(forcedReason('ok' as unknown as MachineCondition)).toBe('connection-lost');
  });

  it('resets on an override state that is not valid', () => {
    const bad: unknown[] = [
      null,
      'x',
      state(Number.NaN),
      state(0),
      state(-0.5),
      state(1.2),
      state(Number.POSITIVE_INFINITY),
      state(0.9, NOW + 1),
      state(0.9, Number.NaN),
      { scale: 0.9, changedAt: null, lastDirection: 'sideways' },
    ];
    for (const s of bad) expect(decideOverride(input({ state: s as OverrideState }), { scale: 0.9 })).toMatchObject({ kind: 'reset', reason: 'invalid-state' });
    const d = expectKind(decideOverride(input({ now: Number.NaN }), { scale: 0.9 }), 'reset');
    expect(d.state.changedAt).toBeNull();
  });

  it('resets when the scale in effect is below the spindle minimum (S changed under it)', () => {
    // S18000 with a 6000 minimum allows 1/3; 0.3 would run the spindle at 5400.
    expect(decideOverride(input({ state: state(0.3) }), { scale: 0.3 })).toMatchObject({ kind: 'reset', reason: 'invalid-state' });
  });

  it('superviseOverride resets on a condition with no proposal at all, and otherwise holds the scale in effect', () => {
    expect(superviseOverride(input({ condition: { ...OK, alarm: true }, state: state(0.7, 0, 'down') }))).toMatchObject({ kind: 'reset', reason: 'alarm' });
    expect(superviseOverride(input({ state: state(0.7, 0, 'down') }))).toMatchObject({ kind: 'hold', reason: 'no-change', scale: 0.7 });
    expect(superviseOverride(input({ state: null as unknown as OverrideState }))).toMatchObject({ kind: 'reset', reason: 'invalid-state' });
    expect(superviseOverride(null as unknown as EnvelopeInput)).toMatchObject({ kind: 'reset', reason: 'invalid-state', state: { changedAt: null } });
    expect(decideOverride(undefined as unknown as EnvelopeInput, { scale: 0.9 })).toMatchObject({ kind: 'reset', reason: 'invalid-state' });
  });
});

describe('rule 2: refusals', () => {
  it('refuses programmed values that are not finite positive numbers', () => {
    for (const bad of [Number.NaN, 0, -1500, Number.POSITIVE_INFINITY, '1500' as unknown as number]) {
      expect(decideOverride(input({ programmed: { feed: bad, rpm: 18_000 } }), { scale: 0.9 })).toMatchObject({ kind: 'refuse', reason: 'invalid-programmed', scale: 1 });
      expect(decideOverride(input({ programmed: { feed: 1500, rpm: bad } }), { scale: 0.9 })).toMatchObject({ kind: 'refuse', reason: 'invalid-programmed' });
    }
    expect(decideOverride(input({ programmed: null as unknown as EnvelopeInput['programmed'] }), { scale: 0.9 })).toMatchObject({ reason: 'invalid-programmed' });
  });

  it('refuses limits that are not valid', () => {
    const base = input().limits;
    const bad = [
      { ...base, spindleMinRpm: -1 },
      { ...base, spindleMinRpm: Number.NaN },
      { ...base, spindleMaxRpm: 0 },
      { ...base, spindleMaxRpm: Number.POSITIVE_INFINITY },
      { ...base, spindleMinRpm: 30_000 },
      { ...base, toolMaxRpm: 0 },
      { ...base, toolMaxRpm: Number.NaN },
      { ...base, axisMaxFeed: -1 },
      { ...base, axisMaxFeed: Number.NaN },
    ];
    for (const limits of bad) expect(decideOverride(input({ limits }), { scale: 0.9 })).toMatchObject({ kind: 'refuse', reason: 'invalid-limits' });
    expect(decideOverride(input({ limits: null as unknown as EnvelopeInput['limits'] }), { scale: 0.9 })).toMatchObject({ reason: 'invalid-limits' });
    const { toolMaxRpm: _t, axisMaxFeed: _a, ...minimal } = base;
    expect(decideOverride(input({ limits: minimal }), { scale: 0.9 }).kind).toBe('apply');
  });

  it('refuses a programmed S above the tool or spindle maximum, or below the spindle minimum, and an F above the axis maximum', () => {
    const lim = input().limits;
    expect(decideOverride(input({ programmed: { feed: 1500, rpm: 25_000 } }), { scale: 0.9 })).toMatchObject({ kind: 'refuse', reason: 'programmed-spindle-above-limit' });
    expect(decideOverride(input({ limits: { ...lim, toolMaxRpm: 16_000 } }), { scale: 0.9 })).toMatchObject({ reason: 'programmed-spindle-above-limit' });
    expect(decideOverride(input({ programmed: { feed: 1500, rpm: 5000 } }), { scale: 0.9 })).toMatchObject({ reason: 'programmed-spindle-below-minimum' });
    expect(decideOverride(input({ programmed: { feed: 6000, rpm: 18_000 } }), { scale: 0.9 })).toMatchObject({ reason: 'programmed-feed-above-axis-max' });
  });

  it('refuses proposals that are not a positive scale, feed or speed (NaN, Infinity, negative, zero, text, empty)', () => {
    const bad: unknown[] = [
      {},
      null,
      'slower',
      { scale: Number.NaN },
      { scale: Number.POSITIVE_INFINITY },
      { scale: Number.NEGATIVE_INFINITY },
      { scale: -0.5 },
      { scale: 0 },
      { feed: 'fast' },
      { rpm: -1 },
      { feed: Number.NaN, rpm: 9000 },
      { scale: 0.9, rpm: Number.POSITIVE_INFINITY },
    ];
    for (const p of bad) {
      const d = expectKind(decideOverride(input({ state: state(0.8, 0, 'down') }), p as OverrideProposal), 'refuse');
      expect(d).toMatchObject({ reason: 'invalid-proposal', scale: 0.8 });
    }
  });
});

describe('rules 3-5: never above programmed, together, never below the spindle minimum', () => {
  it('never raises F or S above programmed (raise feed, raise spindle, raise scale)', () => {
    for (const p of [{ scale: 1.5 }, { feed: 3000 }, { rpm: 30_000 }, { feed: 3000, rpm: 30_000 }]) {
      expect(decideOverride(input(), p)).toMatchObject({ kind: 'hold', reason: 'no-change', scale: 1 });
      const d = expectKind(decideOverride(input({ state: state(0.8, 0, 'up') }), p), 'apply');
      expect(d.target).toBe(1);
      expect(d.clampedBy).toContain('programmed');
      expect(d.scale).toBeCloseTo(0.85, 12);
      expect(d.feed).toBeLessThanOrEqual(1500);
      expect(d.rpm).toBeLessThanOrEqual(18_000);
    }
  });

  it('scales F and S together: a spindle-only proposal moves the feed too', () => {
    const d = expectKind(decideOverride(input(), { rpm: 0.8 * 18_000 }), 'apply');
    expect(d.target).toBeCloseTo(0.8, 12);
    expect(d.scale).toBeCloseTo(0.95, 12);
    expect(d.feed).toBeCloseTo(1500 * 0.95, 9);
    expect(d.rpm).toBeCloseTo(18_000 * 0.95, 9);
    expect(d.clampedBy).toEqual(['rate']);
  });

  it('takes the smallest ratio when a proposal asks F and S to move apart (ratio)', () => {
    const d1 = expectKind(decideOverride(input(), { feed: 1500, rpm: 0.8 * 18_000 }), 'apply');
    expect(d1.target).toBeCloseTo(0.8, 12);
    expect(d1.clampedBy).toContain('ratio');
    const d2 = expectKind(decideOverride(input(), { feed: 0.7 * 1500, rpm: 0.9 * 18_000, scale: 0.95 }), 'apply');
    expect(d2.target).toBeCloseTo(0.7, 12);
    expect(d2.feed / 1500).toBeCloseTo(d2.rpm / 18_000, 12);
  });

  it('never goes below the spindle minimum, and says so at the minimum', () => {
    const min = 6000 / 18_000;
    const d = expectKind(decideOverride(input({ state: state(0.36, 0, 'down') }), { scale: 0.1 }), 'apply');
    expect(d.target).toBeCloseTo(min, 12);
    expect(d.clampedBy).toContain('spindle-minimum');
    expect(d.scale).toBeCloseTo(min, 12);
    expect(d.rpm).toBeGreaterThanOrEqual(6000);
    expect(d.atSpindleMinimum).toBe(true);
    expect(d.message).toMatch(/minimum/);
    const again = expectKind(decideOverride(input({ state: d.state, now: NOW + 10_000 }), { scale: 0.1 }), 'hold');
    expect(again).toMatchObject({ reason: 'no-change', atSpindleMinimum: true });
    expect(again.message).toMatch(/no further/);
  });

  it('a programmed S at the spindle minimum allows no change down', () => {
    const d = decideOverride(input({ programmed: { feed: 1500, rpm: 6000 } }), { scale: 0.5 });
    expect(d).toMatchObject({ kind: 'hold', reason: 'no-change', atSpindleMinimum: true });
  });
});

describe('rule 6: settle', () => {
  it('holds in the first 3 s of a cut, and when the cut start is not a number', () => {
    expect(decideOverride(input({ cutStartedAt: NOW - 2999 }), { scale: 0.9 })).toMatchObject({ kind: 'hold', reason: 'settling', atSpindleMinimum: false });
    expect(decideOverride(input({ cutStartedAt: Number.NaN }), { scale: 0.9 })).toMatchObject({ kind: 'hold', reason: 'settling' });
    expect(decideOverride(input({ cutStartedAt: NOW - ENVELOPE.settleMs }), { scale: 0.9 }).kind).toBe('apply');
  });
});

describe('rule 7: hysteresis', () => {
  it('holds a change smaller than 2 points', () => {
    expect(decideOverride(input(), { scale: 0.99 })).toMatchObject({ kind: 'hold', reason: 'within-hysteresis' });
    expect(decideOverride(input(), { scale: 0.981 })).toMatchObject({ kind: 'hold', reason: 'within-hysteresis' });
    expect(decideOverride(input(), { scale: 0.98 }).kind).toBe('apply');
  });

  it('needs 4 points to reverse the last direction', () => {
    expect(decideOverride(input({ state: state(0.9, 0, 'down') }), { scale: 0.93 })).toMatchObject({ kind: 'hold', reason: 'reversal-hysteresis' });
    expect(decideOverride(input({ state: state(0.9, 0, 'down') }), { scale: 0.94 }).kind).toBe('apply');
    expect(decideOverride(input({ state: state(0.9, 0, 'up') }), { scale: 0.87 })).toMatchObject({ kind: 'hold', reason: 'reversal-hysteresis' });
    expect(decideOverride(input({ state: state(0.9, 0, 'up') }), { scale: 0.86 }).kind).toBe('apply');
    // Same direction: 2 points is enough.
    expect(decideOverride(input({ state: state(0.9, 0, 'down') }), { scale: 0.87 }).kind).toBe('apply');
    expect(decideOverride(input({ state: state(0.9, 0, 'up') }), { scale: 0.93 }).kind).toBe('apply');
  });
});

describe('rule 8: rate, 5 % per 2 s', () => {
  it('holds a change within 2 s of the last one', () => {
    expect(decideOverride(input({ state: state(0.9, NOW - 1999, 'down') }), { scale: 0.7 })).toMatchObject({ kind: 'hold', reason: 'rate-limited', scale: 0.9 });
    expect(decideOverride(input({ state: state(0.9, NOW - 2000, 'down') }), { scale: 0.7 }).kind).toBe('apply');
  });

  it('steps at most 5 points, either way', () => {
    const down = expectKind(decideOverride(input(), { scale: 0.5 }), 'apply');
    expect(down.scale).toBeCloseTo(0.95, 12);
    expect(down.clampedBy).toEqual(['rate']);
    expect(down.state).toEqual({ scale: down.scale, changedAt: NOW, lastDirection: 'down' });
    expect(down.message).toMatch(/95 % \(down\)/);
    const up = expectKind(decideOverride(input({ state: state(0.6, 0, 'up') }), { scale: 1 }), 'apply');
    expect(up.scale).toBeCloseTo(0.65, 12);
    expect(up.state.lastDirection).toBe('up');
    const small = expectKind(decideOverride(input(), { scale: 0.97 }), 'apply');
    expect(small.scale).toBeCloseTo(0.97, 12);
    expect(small.clampedBy).toEqual([]);
  });

  it('the first change needs no wait', () => {
    expect(decideOverride(input({ state: state(1, null, null) }), { scale: 0.9 }).kind).toBe('apply');
  });
});

it.each([
  [{ ...OK, hold: true, alarm: true }, 25000, 'hold'],
  [OK, 25000, 'programmed-spindle-above-limit'],
  [OK, 5000, 'programmed-spindle-below-minimum'],
  [OK, 18000, 'programmed-feed-above-axis-max'],
] as const)('prioritizes machine state and spindle bounds over excess feed for %j at %i rpm', (condition, rpm, reason) => {
  const decision = decideOverride(input({ condition, programmed: { rpm, feed: 5200 }, cutStartedAt: NOW }), { scale: 0.8 });
  expect(decision).toMatchObject({ reason, scale: 1, kind: condition.hold ? 'reset' : 'refuse' });
});

it('allows the exact rpm ceiling, settles before rate limiting and leaves an exact step unclamped', () => {
  const limits = { spindleMinRpm: 100, spindleMaxRpm: 18_000 };
  const exact = input({ limits, state: state(0.05) });
  expect(0.1 - exact.state.scale).toBe(ENVELOPE.maxStep);
  expect(decideOverride(exact, { scale: 0.1 })).toMatchObject({ kind: 'apply', clampedBy: [] });
  expect(decideOverride(input({ cutStartedAt: NOW, state: state(1, NOW) }), { scale: 0.8 }))
    .toMatchObject({ kind: 'hold', reason: 'settling' });
});

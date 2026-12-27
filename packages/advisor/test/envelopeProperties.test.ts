import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ENVELOPE,
  PROGRAMMED_STATE,
  decideOverride,
  forcedReason,
  type EnvelopeDecision,
  type MachineCondition,
  type EnvelopeInput,
  type OverrideProposal,
  type OverrideState,
} from '../src/index.ts';
import { NOW, OK, input } from './envelopeFixture.ts';

// --- Properties -------------------------------------------------------------

const weird = fc.oneof(
  fc.double(),
  fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -0, -1, 1e308),
  fc.double({ min: 1e-3, max: 1e5, noNaN: true }),
);
const maybe = <T>(arb: fc.Arbitrary<T>) => fc.option(arb, { nil: undefined });

/** A plausible, valid scenario: programmed values inside the limits, a valid state. */
const scenario = fc
  .record({
    spindleMin: fc.double({ min: 0, max: 12_000, noNaN: true }),
    spindleSpan: fc.double({ min: 1, max: 30_000, noNaN: true }),
    toolMax: maybe(fc.double({ min: 1000, max: 60_000, noNaN: true })),
    axisMax: maybe(fc.double({ min: 100, max: 20_000, noNaN: true })),
    rpmT: fc.double({ min: 0, max: 1, noNaN: true }),
    feedT: fc.double({ min: 0.01, max: 1, noNaN: true }),
    scaleT: fc.double({ min: 0, max: 1, noNaN: true }),
    since: maybe(fc.integer({ min: 0, max: 10_000 })),
    lastDirection: fc.constantFrom('down', 'up', null),
    cutAgo: maybe(fc.integer({ min: 0, max: 10_000 })),
  })
  .filter((s) => s.toolMax === undefined || s.toolMax >= s.spindleMin)
  .map((s): EnvelopeInput => {
    const spindleMax = s.spindleMin + s.spindleSpan;
    const ceiling = s.toolMax === undefined ? spindleMax : Math.min(spindleMax, s.toolMax);
    const rpm = Math.max(1, s.spindleMin + s.rpmT * (ceiling - s.spindleMin));
    const feed = (s.axisMax ?? 10_000) * s.feedT;
    const minScale = s.spindleMin / rpm;
    const scale = Math.min(1, minScale + s.scaleT * (1 - minScale));
    return {
      programmed: { feed, rpm },
      limits: {
        spindleMinRpm: s.spindleMin,
        spindleMaxRpm: spindleMax,
        ...(s.toolMax === undefined ? {} : { toolMaxRpm: s.toolMax }),
        ...(s.axisMax === undefined ? {} : { axisMaxFeed: s.axisMax }),
      },
      state: { scale: scale > 0 ? scale : 1, changedAt: s.since === undefined ? null : NOW - s.since, lastDirection: s.lastDirection },
      condition: OK,
      now: NOW,
      ...(s.cutAgo === undefined ? {} : { cutStartedAt: NOW - s.cutAgo }),
    };
  });

const proposal = fc.record(
  { scale: weird, feed: weird, rpm: weird },
  { requiredKeys: [] },
) as fc.Arbitrary<OverrideProposal>;

const condition = fc.record({
  hold: fc.boolean(),
  alarm: fc.boolean(),
  fault: fc.boolean(),
  connected: fc.boolean(),
  orphanedMotion: fc.boolean(),
  toolChange: fc.boolean(),
  jobEnded: fc.boolean(),
  pausePressed: maybe(fc.boolean()),
  stopPressed: maybe(fc.boolean()),
}) as fc.Arbitrary<MachineCondition>;

function checkApply(i: EnvelopeInput, d: Extract<EnvelopeDecision, { kind: 'apply' }>): void {
  const { programmed: p, limits: l, state: s } = i;
  const tiny = 1e-9;
  expect(Number.isFinite(d.scale) && Number.isFinite(d.feed) && Number.isFinite(d.rpm)).toBe(true);
  expect(d.scale).toBeLessThanOrEqual(1);
  expect(d.feed).toBeLessThanOrEqual(p.feed);
  expect(d.rpm).toBeLessThanOrEqual(p.rpm);
  expect(d.rpm).toBeLessThanOrEqual(l.spindleMaxRpm);
  if (l.toolMaxRpm !== undefined) expect(d.rpm).toBeLessThanOrEqual(l.toolMaxRpm);
  if (l.axisMaxFeed !== undefined) expect(d.feed).toBeLessThanOrEqual(l.axisMaxFeed);
  expect(d.rpm).toBeGreaterThanOrEqual(l.spindleMinRpm);
  expect(Math.abs(d.feed / p.feed - d.rpm / p.rpm)).toBeLessThan(tiny);
  expect(Math.abs(d.scale - s.scale)).toBeLessThanOrEqual(ENVELOPE.maxStep + tiny);
  expect(Math.abs(d.scale - s.scale)).toBeGreaterThanOrEqual(ENVELOPE.hysteresis - tiny);
  if (s.changedAt !== null) expect(i.now - s.changedAt).toBeGreaterThanOrEqual(ENVELOPE.periodMs);
  if (i.cutStartedAt !== undefined) expect(i.now - i.cutStartedAt).toBeGreaterThanOrEqual(ENVELOPE.settleMs);
  expect(d.state).toEqual({ scale: d.scale, changedAt: i.now, lastDirection: d.scale < s.scale ? 'down' : 'up' });
}

describe('envelope properties (fast-check)', () => {
  it('every applied change obeys every rule, for any proposal (including NaN, Infinity, negatives)', () => {
    fc.assert(
      fc.property(scenario, proposal, (i, p) => {
        const d = decideOverride(i, p);
        expect(['apply', 'hold', 'refuse', 'reset']).toContain(d.kind);
        expect(Number.isFinite(d.scale)).toBe(true);
        if (d.kind === 'apply') checkApply(i, d);
        if (d.kind === 'hold' || d.kind === 'refuse') expect(d.scale).toBe(i.state.scale);
      }),
      { numRuns: 2000 },
    );
  });

  it('any forced condition resets to 100 %, whatever else is true', () => {
    fc.assert(
      fc.property(scenario, proposal, condition, (i, p, c) => {
        const d = decideOverride({ ...i, condition: c }, p);
        if (forcedReason(c) !== null) expect(d).toMatchObject({ kind: 'reset', scale: 1, dropToOff: true });
        else expect(d.kind).not.toBe('reset');
      }),
      { numRuns: 1000 },
    );
  });

  it('never throws and never returns a non-finite scale, for arbitrary hostile input', () => {
    const hostile = fc.record({
      programmed: fc.record({ feed: weird, rpm: weird }),
      limits: fc.record({ spindleMinRpm: weird, spindleMaxRpm: weird, toolMaxRpm: maybe(weird), axisMaxFeed: maybe(weird) }),
      state: fc.record({ scale: weird, changedAt: fc.oneof(fc.constant(null), weird), lastDirection: fc.constantFrom('down', 'up', null, 'x') }),
      condition,
      now: weird,
      cutStartedAt: maybe(weird),
    }) as unknown as fc.Arbitrary<EnvelopeInput>;
    fc.assert(
      fc.property(hostile, proposal, (i, p) => {
        const d = decideOverride(i, p);
        expect(Number.isFinite(d.scale) && d.scale > 0 && d.scale <= 1).toBe(true);
        if (d.kind === 'apply') checkApply(i, d);
      }),
      { numRuns: 2000 },
    );
  });

  it('over a simulated job, changes are at least 2 s apart, at most 5 points each, and stay in [minimum, 100 %]', () => {
    const steps = fc.array(fc.record({ dt: fc.integer({ min: 0, max: 3000 }), scale: fc.double({ min: 0, max: 1.5, noNaN: true }) }), { minLength: 1, maxLength: 200 });
    fc.assert(
      fc.property(steps, (seq) => {
        let s: OverrideState = PROGRAMMED_STATE;
        let now = 0;
        const applied: { t: number; scale: number; from: number }[] = [];
        for (const step of seq) {
          now += step.dt;
          const i = input({ state: s, now });
          const d = decideOverride(i, { scale: step.scale });
          if (d.kind === 'apply') {
            checkApply(i, d);
            applied.push({ t: now, scale: d.scale, from: s.scale });
            s = d.state;
          }
          expect(s.scale).toBeGreaterThanOrEqual(6000 / 18_000 - 1e-12);
          expect(s.scale).toBeLessThanOrEqual(1);
        }
        for (let k = 1; k < applied.length; k++) {
          expect((applied[k] as { t: number }).t - (applied[k - 1] as { t: number }).t).toBeGreaterThanOrEqual(ENVELOPE.periodMs);
        }
        for (const a of applied) expect(Math.abs(a.scale - a.from)).toBeLessThanOrEqual(ENVELOPE.maxStep + 1e-12);
      }),
      { numRuns: 500 },
    );
  });
});

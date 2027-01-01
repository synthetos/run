/** T-S147, part 6: a Stop job from another tab lifts only when it is fresh, one from a phone only while the machine moves. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { SessionIntent, SessionState, StopOrigin } from '../src/index.ts';
import { runUntil } from './jobHarness.ts';
import { classifyLine } from '@synthetos/protocol';
import { LiftDriver, cutting, liftBoard, liftOf } from './liftHarness.ts';

const PRESSED = 1_000_001;
const stop = (origin: StopOrigin, press?: string): SessionIntent => ({ intent: 'stopJob', origin, ...(press === undefined ? {} : { press }) });

let moving: SessionState;
let paused: SessionState;
beforeAll(async () => {
  const h = await liftBoard();
  await cutting(h);
  moving = h.session.state;
  h.session.feedhold();
  await runUntil(h, () => h.session.state.job?.phase === 'paused');
  paused = h.session.state;
}, 30_000);

/** The board's newest status report came `age` ms before the press. */
function reported(age: number, live: Partial<SessionState['live']> = {}, job: Parameters<typeof LiftDriver.prototype.press>[0] = stop('phone')) {
  const lift = moving.job?.lift;
  if (lift?.state !== 'armed') throw new Error('not armed');
  return new LiftDriver(moving, { live: { ...moving.live, stat: 5, vel: 300, ...live } }, { lift: { ...lift, reportAt: PRESSED - age } }).press(job).lift;
}

describe('another tab', () => {
  it.each([0, 999, 1000])('pressed %i ms ago: as if pressed here, running or paused', (tabAgeMs) => {
    for (const s of [moving, paused]) expect(new LiftDriver(s).press(stop({ tabAgeMs })).lift).toMatchObject({ state: 'open' });
  });

  it.each([1001, -1, Number.NaN, Number.POSITIVE_INFINITY])('an age of %d ms: the stop alone, for good', (tabAgeMs) => {
    const late = new LiftDriver(moving).press(stop({ tabAgeMs }));
    expect(late.lift).toEqual({ state: 'closed', why: 'thisStop' });
    expect(late.press(stop({ tabAgeMs: 1 })).lift).toEqual({ state: 'closed', why: 'thisStop' });
    expect(late.state.motion?.reason).toBe('stopJob');
  });
});

describe('a phone', () => {
  it('each status report of this run is noted, and nothing else is', () => {
    const say = (line: string) => new LiftDriver(moving).send({ type: 'inbound', epoch: moving.epoch, at: PRESSED, event: classifyLine(line) }).lift;
    const first = (moving.job?.lift as { reportAt?: number }).reportAt;
    expect(first).toBeGreaterThan(0);
    expect(say('{"qr":20}')).toMatchObject({ state: 'armed', reportAt: first });
    expect(say('{"sr":{"posx":3}}')).toMatchObject({ state: 'armed', reportAt: PRESSED });
  });

  it.each([0, 499, 500])('with a report %i ms old that shows it moving: the lift may follow', (age) => {
    expect(reported(age)).toMatchObject({ state: 'open' });
  });

  it.each<[string, number, Partial<SessionState['live']>]>([
    ['a report 501 ms old', 501, {}],
    ['standing still', 10, { vel: 0 }],
    ['no speed known', 10, { vel: undefined } as never],
    ['another state', 10, { stat: 3 }],
    ['a hold', 10, { hold: 2 }],
  ])('%s: the stop alone', (_name, age, live) => {
    expect(reported(age, live)).toEqual({ state: 'closed', why: 'thisStop' });
  });

  it('without any report in this run: the stop alone', () => {
    const lift = moving.job?.lift;
    if (lift?.state !== 'armed') throw new Error('not armed');
    expect(new LiftDriver(moving, {}, { lift: { state: 'armed', bound: lift.bound } }).press(stop('phone')).lift).toEqual({ state: 'closed', why: 'thisStop' });
  });

  it('while paused, or with only the end of the file left: the stop alone', () => {
    expect(new LiftDriver(paused).press(stop('phone')).lift).toEqual({ state: 'closed', why: 'thisStop' });
    for (const phase of ['ending', 'draining'] as const) {
      const lift = moving.job?.lift;
      const d = new LiftDriver(moving, {}, { phase, lift: { ...lift, reportAt: PRESSED } as never });
      expect(d.press(stop('phone')).lift).toEqual({ state: 'closed', why: 'thisStop' });
    }
  });
});

describe('one press that arrives twice', () => {
  it.each<[string, StopOrigin, StopOrigin]>([
    ['the page, then its own message', 'page', { tabAgeMs: 2 }],
    ['its own message, then the page', { tabAgeMs: 2 }, 'page'],
    ['a copy that is late', 'page', { tabAgeMs: 5000 }],
  ])('counts once: %s', (_name, first, second) => {
    const d = new LiftDriver(moving).press(stop(first, 'a')).press(stop(second, 'a'));
    expect(d.lift).toMatchObject({ state: 'open', press: 'a' });
    expect(d.press(stop('page', 'b')).lift).toEqual({ state: 'closed', why: 'pressedAgain' });
  });

  it('counts as another press once the queue has been cleared', async () => {
    const h = await liftBoard();
    await cutting(h);
    h.session.stopJob('page', 'a');
    await runUntil(h, () => h.session.state.motion?.phase === 'flush');
    h.session.stopJob({ tabAgeMs: 200 }, 'a');
    expect(liftOf(h)).toEqual({ state: 'closed', why: 'pressedAgain' });
  });

  it('a second copy never makes up for a first one that came too late', () => {
    const d = new LiftDriver(moving).press(stop({ tabAgeMs: 1500 }, 'a')).press(stop('page', 'a'));
    expect(d.lift).toEqual({ state: 'closed', why: 'thisStop' });
  });

  it('the whole stop with both copies ends with Z at Safe Z', async () => {
    const h = await liftBoard();
    await cutting(h);
    h.session.stopJob('page', 'a');
    void h.session.stopWritten('stopJob', { origin: { tabAgeMs: 1 }, press: 'a' });
    expect(await runUntil(h, () => h.session.state.job?.phase === 'stopped', 20_000)).toBe(true);
    expect(liftOf(h)).toEqual({ state: 'closed', why: 'reached' });
  });
});

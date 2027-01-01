/**
 * T-S147, part 8: the stops that never lift, seen on the wire. The board is listed, Z is homed at its top and the
 * choice is Automatic, so only the case itself keeps Z where it is: no lift line, and not even the lift's own reads.
 */
import { describe, expect, it } from 'vitest';
import type { SessionIntent } from '../src/index.ts';
import { runUntil, start, writes } from './jobHarness.ts';
import { DOWN, LiftDriver, bytes, cutting, liftBoard, liftOf } from './liftHarness.ts';
import type { Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

/** Read by nothing but the lift. */
const LIFT_READ = '{"com":null}';
const lifts = (after: readonly string[]) => after.filter((w) => w.startsWith('G53') || w === 'G90 G21' || w === LIFT_READ);

/** What the board got in the 6 s after `act`. */
async function after(h: Harness, act: () => void): Promise<string[]> {
  const from = writes(h).length;
  act();
  await h.run(6000);
  return writes(h).slice(from);
}

/** A line the session did not write: its answer reaches the session as one nobody asked for. */
const behind = (h: Harness, line: string): void => h.endpoint.hostWrite(bytes(line));

const UNASKED = '{"fb":null}\n';

/** `DOWN`, with `line` after its first moves. */
const withStop = (line: string): string => DOWN.split('\n').flatMap((l, i) => (i === 8 ? [line, l] : [l])).join('\n');

describe('the same stop with nothing against it', () => {
  it('lifts, with its reads', async () => {
    const h = await liftBoard();
    await cutting(h);
    expect(lifts(await after(h, () => h.session.stopJob('page')))).toEqual([LIFT_READ, 'G90 G21', 'G53 G0 Z4']);
  });
});

it.each(['checking', 'preparing'] as const)('Stop job between Start and the first line (%s): the full stop, and no lift', async (phase) => {
  const h = await liftBoard();
  await start(h, DOWN);
  expect(await runUntil(h, () => h.session.state.job?.phase === phase, 5000, 0.2)).toBe(true);
  const sent = await after(h, () => {
    h.session.stopJob('page');
    // A stop during the check arms nothing: this run never starts.
    if (phase === 'checking') expect(liftOf(h)).toBeUndefined();
  });
  expect(sent).toEqual(expect.arrayContaining(['!', 'M5', 'M9']));
  expect(lifts(sent)).toEqual([]);
  expect(h.session.state.job).toMatchObject({ phase: 'stopped' });
});

describe('never a lift, never one of its reads', () => {
  it.each<[string, SessionIntent]>([
    ['Spindle off', { intent: 'spindleOffNow' }],
    ['Pause', { intent: 'feedhold' }],
  ])('after %s while the file runs', async (_name, request) => {
    const h = await liftBoard();
    await cutting(h);
    expect(lifts(await after(h, () => h.session.request(request)))).toEqual([]);
  });

  it.each([
    ['a tool change', 'M5\nT2 M6', 'toolChange'],
    ['M0', 'M0', 'programStop'],
  ])('at %s', async (_name, line, phase) => {
    const h = await liftBoard();
    await start(h, withStop(line));
    expect(await runUntil(h, () => h.session.state.job?.phase === phase)).toBe(true);
    await h.run(500);
    const wire = await after(h, () => h.session.stopJob('page'));
    expect(lifts(wire)).toEqual([]);
    expect(h.session.state.job?.phase).toBe('stopped');
  });

  it('with no job', async () => {
    const h = await liftBoard();
    expect(lifts(await after(h, () => h.session.stopJob('page')))).toEqual([]);
  });

  it('for the full stop Run starts itself after a fault', async () => {
    const h = await liftBoard();
    await cutting(h);
    const wire = await after(h, () => behind(h, UNASKED));
    expect(h.session.state.overlays).toContain('FAULT');
    expect(wire).toContain('%');
    expect(lifts(wire)).toEqual([]);
  });

  it('for a Stop job under a fault', async () => {
    const h = await liftBoard();
    await cutting(h);
    behind(h, UNASKED);
    expect(await runUntil(h, () => h.session.state.overlays.includes('FAULT'), 1000, 1)).toBe(true);
    expect(lifts(await after(h, () => h.session.stopJob('page')))).toEqual([]);
  });
});

describe('a stop that began without this run', () => {
  it('Stop job while the board is still identified after a lost link', async () => {
    const h = await liftBoard();
    await cutting(h);
    h.endpoint.disconnect();
    await h.run(100);
    h.endpoint.reconnect();
    h.session.request({ intent: 'acknowledgeLost' });
    void h.session.connect(PORT);
    expect(await runUntil(h, () => h.session.state.base === 'IDENTIFYING', 5000, 1)).toBe(true);
    const wire = await after(h, () => h.session.stopJob('page'));
    expect(wire[0]).toBe('!');
    expect(wire).toContain('M5');
    expect(lifts(wire).filter((w) => w !== LIFT_READ)).toEqual([]);
  });

  it('the stop at the end of the grace period of a silent board', async () => {
    const h = await liftBoard();
    await cutting(h);
    const stale = new LiftDriver(h.session.state, { overlays: ['STALE'], stale: { at: 0, silentForMs: 3000 } }, { phase: 'failed', endedAt: 1, faultStopAt: 1_000_000 });
    stale.send({ type: 'timer', id: 'job', seq: stale.state.timers.job as number, at: 1_000_001 });
    expect(stale.state.motion?.reason).toBe('stopJob');
    expect(stale.lift).toEqual({ state: 'closed', why: 'notClear' });
  });
});

describe('something happens between the press and the lift', () => {
  const PHASES = ['hold', 'flush', 'finish', 'lift'] as const;

  async function pressedUntil(phase: (typeof PHASES)[number]): Promise<Harness> {
    const h = await liftBoard();
    await cutting(h);
    h.session.stopJob('page');
    expect(await runUntil(h, () => h.session.state.motion?.phase === phase, 5000, 1)).toBe(true);
    return h;
  }
  const moved = (wire: readonly string[]) => wire.filter((w) => w.startsWith('G53'));

  it.each(PHASES)('the board resets (%s)', async (phase) => {
    const h = await pressedUntil(phase);
    expect(moved(await after(h, () => behind(h, '\x18')))).toEqual([]);
    expect(liftOf(h)?.state).toBe('closed');
  });

  it.each(PHASES)('the cable comes out (%s): no lift then, and none on the next connection', async (phase) => {
    const h = await pressedUntil(phase);
    expect(moved(await after(h, () => h.endpoint.disconnect()))).toEqual([]);
    expect(h.session.state.overlays).toContain('LOST');
    expect(liftOf(h)?.state).toBe('closed');
    h.endpoint.reconnect();
    h.session.request({ intent: 'acknowledgeLost' });
    void h.session.connect(PORT);
    await h.run(6000);
    expect(h.transports).toHaveLength(2);
    expect(writes(h).length).toBeGreaterThan(5);
    // Connecting reads the outputs once itself, as the connection before did.
    expect(lifts(writes(h)).filter((w) => w !== LIFT_READ)).toEqual([]);
  });

  it.each(['finish', 'lift'] as const)('one answer too many, without a line number (%s)', async (phase) => {
    const h = await pressedUntil(phase);
    expect(moved(await after(h, () => behind(h, 'G4 P0\n')))).toEqual([]);
    expect(liftOf(h)?.state).toBe('closed');
  });
});

describe('one lift for one run', () => {
  it('a Stop job after the lift moves nothing', async () => {
    const h = await liftBoard();
    await cutting(h);
    await after(h, () => h.session.stopJob('page'));
    expect(liftOf(h)).toEqual({ state: 'closed', why: 'reached' });
    expect(lifts(await after(h, () => h.session.stopJob('page')))).toEqual([]);
  });

  it('the next run may lift again', async () => {
    const h = await liftBoard();
    await cutting(h);
    await after(h, () => h.session.stopJob('page'));
    await cutting(h);
    expect(lifts(await after(h, () => h.session.stopJob('page')))).toEqual([LIFT_READ, 'G90 G21', 'G53 G0 Z4']);
  });
});

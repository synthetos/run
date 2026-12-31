/**
 * Spindle off while a job is active. Test board, 2026-12-31: at an M0 the board accepted M5 and M9, kept them in the
 * planner behind the hold, and the spindle turned until Resume. So wherever the board holds, or may hold, it is the
 * full stop; at a breakpoint and a tool change M5 and M9 alone act at once and the job is kept.
 */
import { STOP_TEXT } from '@synthetos/safety';
import { describe, expect, it } from 'vitest';
import type { SessionState } from '../src/index.ts';
import { offActsAtOnce } from '../src/session/offAtStop.ts';
import { jobHarness, runUntil, start, writes } from './jobHarness.ts';
import { withJob } from './jobLayerHarness.ts';
import type { Harness } from './sessionHarness.ts';

const FILE = (stop: string) => ['G21 G90', 'M3 S1000', 'M8', 'G1 X2 F600', stop, 'G1 X40', 'G1 X0', 'M30'].join('\n');
const phase = (h: Harness) => h.session.snapshot.job?.phase;
const off = (h: Harness) => h.device.snapshot().spindle === 'off' && !h.device.snapshot().coolant.flood;

async function stoppedAt(line: string, at: string, breakpoints: number[] = []): Promise<Harness> {
  const h = await jobHarness({ rxm: 1 });
  if (line === 'M1') (h.device as unknown as { settings: { setRam(k: string, v: number): void } }).settings.setRam('os', 1);
  await start(h, FILE(line), breakpoints);
  expect(await runUntil(h, () => phase(h) === at, 20_000)).toBe(true);
  await h.run(at === 'running' ? 0 : 500);
  return h;
}

/** Places where the board holds its queue or moves. */
const HOLDS: Readonly<Record<string, () => Promise<Harness>>> = {
  'at an M0': () => stoppedAt('M0', 'programStop'),
  // Run does not know that this board stops at M1: to it the job still runs.
  'at an M1 with the optional stop on': async () => {
    const h = await stoppedAt('M1', 'running');
    await h.run(1500);
    expect(h.device.snapshot()).toMatchObject({ stat: 3, hold: 6 });
    return h;
  },
  'at an M0 with a breakpoint on it': () => stoppedAt('M0', 'breakpoint', [5]).then(async (h) => {
    expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'programStop', 5000)).toBe(true);
    return h;
  }),
  'at an M0 with a breakpoint after it': () => stoppedAt('M0', 'programStop', [6]),
  'while it moves': async () => {
    const h = await stoppedAt('G1 X3', 'running');
    expect(await runUntil(h, () => (h.session.state.live.vel ?? 0) > 100, 5000)).toBe(true);
    return h;
  },
  'while it is paused': async () => {
    const h = await stoppedAt('G1 X3', 'running');
    await h.run(500);
    h.session.feedhold();
    expect(await runUntil(h, () => phase(h) === 'paused', 5000)).toBe(true);
    return h;
  },
};

describe.each(Object.keys(HOLDS))('%s', (place) => {
  it.each([undefined, 'spindle', 'coolant'] as const)('off (%s) is Stop job: spindle and coolant off at once, the job ended', async (outputs) => {
    const h = await (HOLDS[place] as () => Promise<Harness>)();
    expect(off(h)).toBe(false);
    const from = writes(h).length;
    expect(h.session.request({ intent: 'spindleOffNow', ...(outputs === undefined ? {} : { outputs }) })).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'stopped', 3000)).toBe(true);
    expect(off(h)).toBe(true);
    const sent = writes(h).slice(from).map((w) => w.trim());
    expect(sent[0]).toBe('!');
    expect(sent.filter((w) => /^[MN]\d/.test(w))).toEqual(['M5', 'M9']);
    expect(h.session.state).toMatchObject({ motion: null, fault: null, notices: { motion: { kind: 'stopped', text: STOP_TEXT.stopped } } });
    expect(h.session.request({ intent: 'resume', spindleRestart: true })).toMatchObject({ allowed: false });
  });
});

it.each([['a breakpoint', 'G1 X3', 'breakpoint', [5]], ['a tool change', 'T1 M6', 'toolChange', []]] as const)('at %s: M5 and M9 alone act at once, and the job is kept', async (_, line, at, breakpoints) => {
  const h = await stoppedAt(line, at, [...breakpoints]);
  expect(off(h)).toBe(at === 'toolChange'); // Run turned them off there before the card came
  const from = writes(h).length;
  expect(h.session.spindleOffNow()).toEqual({ allowed: true });
  await h.run(100);
  expect(off(h)).toBe(true);
  expect(writes(h).slice(from).filter((w) => !w.startsWith('{'))).toEqual(['M5', 'M9']);
  expect(phase(h)).toBe(at);
});

it('while the job goes back after a tool change: Stop job, and the spindle is not started again', async () => {
  const h = await stoppedAt('T1 M6', 'toolChange');
  expect(h.session.request({ intent: 'resume', spindleRestart: true })).toEqual({ allowed: true });
  expect(phase(h)).toBe('resuming');
  expect(h.session.spindleOffNow()).toEqual({ allowed: true });
  expect(await runUntil(h, () => phase(h) === 'stopped', 5000)).toBe(true);
  await h.run(3000);
  expect(off(h)).toBe(true);
});

it('Stop job when the state of the board is not known', async () => {
  const { state } = (await stoppedAt('G1 X3', 'breakpoint', [5])).session;
  const live = (patch: object): SessionState => ({ ...state, live: { ...state.live, ...patch } });
  expect(offActsAtOnce(state)).toBe(true);
  expect(offActsAtOnce({ ...state, overlays: ['STALE'] })).toBe(false);
  expect(offActsAtOnce({ ...state, base: 'RUNNING' })).toBe(false);
  expect(offActsAtOnce(withJob(state, { stop: { kind: 'barrier', index: 4 } }))).toBe(false);
  for (const sending of ['outputsOff', 'resuming', 'pausing'] as const) expect(offActsAtOnce(withJob(state, { phase: sending }))).toBe(false);
  for (const patch of [{ stat: undefined }, { hold: undefined }, { vel: undefined }, { hold: 6 }, { vel: 1 }, { stat: 5 }, { stat: 6 }]) expect(offActsAtOnce(live(patch))).toBe(false);
});

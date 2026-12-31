/**
 * Spindle off while a job is active is the full stop (SAFETY §4.4), at its stops too. Test board, 2026-12-31: at an M0
 * the board accepted M5 and M9, kept them in the planner behind the hold, and the spindle turned until Resume.
 */
import { STOP_TEXT } from '@synthetos/safety';
import { describe, expect, it } from 'vitest';
import { jobHarness, runUntil, start, writes } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const FILE = (stop: string) => ['G21 G90', 'M3 S1000', 'M8', 'G1 X2 F600', stop, 'G1 X40', 'G1 X0', 'M30'].join('\n');
const phase = (h: Harness) => h.session.snapshot.job?.phase;

/** A job that runs, or waits at one of its stops, with the board's outputs as they are there. */
const PLACES: Readonly<Record<string, () => Promise<Harness>>> = {
  'at a program stop': () => stoppedAt('M0', 'programStop'),
  'at a breakpoint': () => stoppedAt('G1 X3', 'breakpoint', [5]),
  'at a tool change': () => stoppedAt('T1 M6', 'toolChange'),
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

async function stoppedAt(line: string, at: string, breakpoints: number[] = []): Promise<Harness> {
  const h = await jobHarness({ rxm: 1 });
  await start(h, FILE(line), breakpoints);
  expect(await runUntil(h, () => phase(h) === at, 20_000)).toBe(true);
  await h.run(at === 'running' ? 0 : 500);
  return h;
}

describe.each(Object.keys(PLACES))('Spindle off %s', (place) => {
  it('turns the spindle and the coolant off at once and ends the job', async () => {
    const h = await (PLACES[place] as () => Promise<Harness>)();
    const off = () => h.device.snapshot().spindle === 'off' && !h.device.snapshot().coolant.flood;
    expect(off()).toBe(place === 'at a tool change');
    const from = writes(h).length;
    expect(h.session.spindleOffNow()).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'stopped', 3000)).toBe(true);
    expect(off()).toBe(true);
    const sent = writes(h).slice(from).map((w) => w.trim());
    expect(sent[0]).toBe('!');
    expect(sent.filter((w) => /^[MN]\d/.test(w))).toEqual(['M5', 'M9']);
    expect(h.session.state).toMatchObject({ motion: null, fault: null, notices: { motion: { kind: 'stopped', text: STOP_TEXT.stopped } } });
    expect(h.session.request({ intent: 'resume', spindleRestart: true })).toMatchObject({ allowed: false });
  });
});

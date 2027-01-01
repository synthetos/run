/**
 * What Start waits for (startReads.ts). A file that cuts in a system the board is not in has its zero from that
 * system's own offset, so Start waits for it too (SA-1). A change of zero that is still being checked is a wait, not a
 * busy machine, and a single read on its way holds nothing up.
 */
import { expect, it } from 'vitest';
import { startReads } from '../src/session/startReads.ts';
import { asked, deafTo, ended, JOB, positioned } from './afterJobHarness.ts';
import { confirmFor, jobLines, runUntil, writes } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const start = (h: Harness) => h.session.startJob([], confirmFor(h));
const phase = (h: Harness) => h.session.state.job?.phase;
const waits = (h: Harness) => h.session.snapshot.startReads;
const at = (h: Harness, token: string) => h.session.state.values[token]?.at ?? -1;
const over = (h: Harness) => h.session.state.job?.endedAt as number;
const offered = (h: Harness, ms = 1000) => runUntil(h, () => waits(h) === null, ms, 1);

/** Cuts in G55, moves it after the last cut and goes back to the board's G54. */
const MOVES_G55 = 'G21 G90\nG55\nG0 X1 Y1\nG1 X3 Y4 F3000\nG10 L2 P2 X30 Y10\nG54\nG0 X0';
/** The same in both systems. */
const BOTH = 'G21 G90\nG54\nG1 X2 F3000\nG55\nG1 X3\nG10 L2 P2 X30\nG54\nG0 X0';

it.each([MOVES_G55, BOTH])('Start waits for the offset of the system the file cuts in, and for the board\'s own', async (text) => {
  const h = await ended(text);
  const reasons = new Set<string>();
  while (waits(h) !== null) {
    const decision = start(h);
    expect(decision.allowed).toBe(false);
    reasons.add(decision.allowed ? '' : decision.reason);
    await h.run(1);
  }
  expect([...reasons]).toEqual(['Wait a moment.']);
  for (const token of ['unit', 'coor', 'ofs', 'g92', 'g54', 'g55']) expect(at(h, token), token).toBeGreaterThanOrEqual(over(h));
  expect(h.session.state.values['g55']?.value).toMatchObject({ x: 30 });
  expect(start(h)).toEqual({ allowed: true });
});

it('a file in the board\'s own system waits for none of them', async () => {
  const h = await ended(JOB);
  await offered(h);
  expect(at(h, 'g54')).toBeLessThan(over(h));
  expect(start(h)).toEqual({ allowed: true });
});

it('without a file there is nothing more to wait for', async () => {
  const h = await ended(MOVES_G55);
  await runUntil(h, () => h.session.snapshot.connectionReads === null, 1000, 1);
  expect(waits(h)).toBe('read');
  expect(h.session.loadJob(null)).toEqual({ allowed: true });
  expect(waits(h)).toBeNull();
});

it('a file checked without a known system uses the board\'s own, and waits for nothing more', async () => {
  const h = await ended(MOVES_G55);
  await runUntil(h, () => h.session.snapshot.connectionReads === null, 1000, 1);
  const s = h.session.state;
  const job = s.job as NonNullable<typeof s.job>;
  const report = job.report as NonNullable<typeof job.report>;
  expect(startReads(s)).toBe('read');
  expect(startReads({ ...s, job: { ...job, report: { ...report, zeros: [{ system: null, axes: ['X'] }] } } })).toBeNull();
});

it('a jog waits for the board\'s own zero alone, whatever the open file cuts in', async () => {
  const h = await ended(MOVES_G55);
  await runUntil(h, () => h.session.snapshot.connectionReads === null && positioned(h), 1000, 1);
  expect(waits(h)).toBe('read');
  expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 500 })).toEqual({ allowed: true });
});

it.each(['g92', 'g54', 'g55'])('without an answer for %s Start stays off, and comes on once it is read', async (token) => {
  const h = await ended(MOVES_G55);
  const line = deafTo(h, token);
  const from = writes(h).length;
  expect(await runUntil(h, () => waits(h) === 'silent', 12_000)).toBe(true);
  expect(asked(h, from, token)).toBe(2);
  expect(waits(h)).toBe('silent');
  expect(start(h)).toMatchObject({ allowed: false, reason: 'No status from the machine.' });
  expect(h.session.snapshot.connectionReads).toBeNull();
  line.heard();
  expect(await offered(h, 12_000)).toBe(true);
  expect(at(h, token)).toBeGreaterThanOrEqual(over(h));
  expect(start(h)).toEqual({ allowed: true });
});

it.each([
  ['a temporary offset', { intent: 'tempOffset', axes: ['y'] }],
  ['another system', { intent: 'selectCoordSystem', system: 3 }],
  ['a zero', { intent: 'setWorkZero', axes: ['x'] }],
] as const)('%s: Start is off while it is checked, and is taken from the moment it is on', async (_name, request) => {
  for (let later = 0; later <= 60; later += 4) {
    const h = await ended(JOB);
    await h.run(3000);
    expect(h.session.request(request)).toEqual({ allowed: true });
    expect(waits(h)).toBe('read');
    expect(start(h)).toMatchObject({ allowed: false, reason: 'Wait a moment.', remedy: '' });
    expect(await offered(h, 3000)).toBe(true);
    await h.run(later);
    expect(start(h), `${later} ms`).toEqual({ allowed: true });
    const from = writes(h).length;
    expect(await runUntil(h, () => phase(h) === 'done', 60_000, 5), `${later} ms`).toBe(true);
    expect(jobLines(h, from).length).toBeGreaterThan(0);
  }
}, 120_000);

it('Stop job wins while the read before the check is still on its way', async () => {
  const h = await ended(JOB);
  await h.run(3000);
  expect(h.session.request({ intent: 'setWorkZero', axes: ['x'] })).toEqual({ allowed: true });
  await offered(h, 3000);
  expect(h.session.state.expected.some((e) => e.purpose === 'request' && !e.late)).toBe(true);
  const from = writes(h).length;
  expect(start(h)).toEqual({ allowed: true });
  expect(h.session.request({ intent: 'stopJob' })).toEqual({ allowed: true });
  await h.run(4000);
  expect(jobLines(h, from)).toEqual([]);
  expect(phase(h)).not.toBe('running');
});

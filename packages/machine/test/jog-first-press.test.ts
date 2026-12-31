/**
 * Bench 201, 2026-12-31 (P1-2): after a homing and a file check, or at a tool change, the first jog on an axis sent
 * `unit`, the axis group and `mpo`, and no G1. The file check had replaced the axis group the homing had read
 * together with its units.
 */
import { expect, it } from 'vitest';
import type { Harness } from './sessionHarness.ts';
import { JOBS_RELEASE_NO_FI, confirmFor, load, runUntil, writes } from './jobHarness.ts';
import { refreshPosition } from './refreshPosition.ts';
import { BUILD_450_02, EN_450_02_APPROVED, probeHarness } from './probeHarness.ts';

const step = { intent: 'jog', feed: 1000, distanceMm: 1 } as const;
const moves = (h: Harness, from: number) => writes(h).slice(from).filter(line => line.includes('G91 G1'));

async function homed() {
  const fb = 450.07;
  const h = await probeHarness({
    device: { build: { ...BUILD_450_02, fb }, rxm: 1 },
    session: { release: { ...JOBS_RELEASE_NO_FI, settings: true }, manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
    eeprom: { xam: 1, yam: 1, zam: 1, aam: 0, xsn: 1, xsv: 1500, xtm: 150, ysn: 1, ysv: 1500, ytm: 150, zsn: 0, zsx: 1, zsv: 400, ztn: 0, ztm: 40 },
  });
  expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
  await h.run(400);
  for (const axis of ['z', 'x', 'y'] as const) {
    expect(h.session.request({ intent: 'home', axes: [axis] })).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.motion === null && h.session.state.notices.homedAxes?.includes(axis) === true, 60_000)).toBe(true);
  }
  await h.run(1000);
  return h;
}

it.each([['x', 1], ['y', 1], ['z', -1]] as const)('the first %s press after a homing and a file check moves once', async (axis, direction) => {
  const h = await homed();
  await load(h, 'G21 G90\nG1 X5 F600\nM30');
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'ready')).toBe(true);
  const from = writes(h).length;
  expect(h.session.request({ ...step, axes: { [axis]: direction } })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null)).toBe(true);
  expect(moves(h, from)).toHaveLength(1);
});

it('the first press after a typed move moves once', async () => {
  const h = await homed();
  expect(h.session.request({ intent: 'typedMove', line: 'G1 X2 F600' })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null)).toBe(true);
  expect(writes(h).some(line => line.includes('G1 X2'))).toBe(true);
  await refreshPosition(h);
  const from = writes(h).length;
  expect(h.session.request({ ...step, axes: { y: 1 } })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null)).toBe(true);
  expect(moves(h, from)).toHaveLength(1);
});

it.each([['x', 1], ['z', -1]] as const)('the first %s press at a tool change moves once', async (axis, direction) => {
  const h = await homed();
  await load(h, 'G21 G90\nG1 X5 F600\nT1 M6\nG1 X10\nM30');
  expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'toolChange')).toBe(true);
  // The Position card asks for the position at the change (01:05:19.29 in the capture).
  await refreshPosition(h);
  const from = writes(h).length;
  expect(h.session.request({ ...step, axes: { [axis]: direction } })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null)).toBe(true);
  expect(moves(h, from)).toHaveLength(1);
});

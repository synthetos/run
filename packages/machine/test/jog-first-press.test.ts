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

/** One press gives exactly one move, or a refusal that is shown and no move, now or later. */
async function pressOnce(h: Harness, axis: 'x' | 'y' | 'z', direction: 1 | -1): Promise<'moved' | 'refused'> {
  const from = writes(h).length;
  const before = h.device.snapshot().position['xyz'.indexOf(axis)] as number;
  const decision = h.session.request({ ...step, axes: { [axis]: direction } });
  await h.run(3000);
  expect(h.session.state.motion).toBeNull();
  const moved = (h.device.snapshot().position['xyz'.indexOf(axis)] as number) - before;
  if (moves(h, from).length === 0) {
    expect(moved).toBeCloseTo(0, 3);
    const shown = decision.allowed ? h.session.snapshot.notices.motion?.text : decision.reason;
    expect(shown).toMatch(/Try the jog again\.|Checking . travel/);
    return 'refused';
  }
  expect(moves(h, from)).toHaveLength(1);
  // A millimetre is a millimetre, whatever unit the board was left in.
  expect(moved).toBeCloseTo(direction, 3);
  return 'moved';
}

const press = [['x', 1], ['y', 1], ['z', -1]] as const;

it('Board > Inputs write, then Home all: the first press on each axis moves once (the first case on the bench)', async () => {
  const h = await homed();
  expect(h.session.writeSetting('xsv', 1400).allowed).toBe(true);
  expect(await runUntil(h, () => h.session.snapshot.settingWrite?.outcome === 'verified')).toBe(true);
  expect(h.session.request({ intent: 'home', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null && h.session.snapshot.base === 'IDLE_HOMED', 120_000)).toBe(true);
  // On the bench (00:56:10 in the capture) the file was checked between the homing and the presses.
  await load(h, 'G21 G90\nG1 X5 F600\nM30');
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'ready')).toBe(true);
  for (const [axis, direction] of press) expect(await pressOnce(h, axis, direction), axis).toBe('moved');
});

it('a settings write and the page\'s re-read between the check and the press never give a silent press', async () => {
  const h = await homed();
  await load(h, 'G21 G90\nG1 X5 F600\nM30');
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'ready')).toBe(true);
  expect(h.session.loadJob(null)).toEqual({ allowed: true });
  expect(h.session.writeSetting('xtm', 140)).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.snapshot.settingWrite?.outcome === 'verified')).toBe(true);
  // The write ended the homing, so no old limit is checked: the press moves.
  expect(h.session.state.notices.homedAxes).toEqual([]);
  expect(await pressOnce(h, 'x', 1)).toBe('moved');
  expect(h.session.request({ intent: 'home', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.snapshot.base === 'IDLE_HOMED', 120_000)).toBe(true);
  // The page reads every group again after a write: these answers carry no unit of their own.
  expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
  await h.run(1000);
  for (const [axis, direction] of press) {
    if (await pressOnce(h, axis, direction) === 'refused') expect(await pressOnce(h, axis, direction), axis).toBe('moved');
  }
  await expectPastTravel(h, 140);
});

/** X travels 0 to `limit` mm: the second jog of 100 mm stops at it, in either unit. */
async function expectPastTravel(h: Harness, limit: number): Promise<void> {
  const far = async () => {
    const decision = h.session.request({ ...step, feed: 5000, distanceMm: 100, axes: { x: 1 } });
    await h.run(20_000);
    return decision.allowed ? h.session.snapshot.notices.motion?.text : decision.reason;
  };
  await refreshPosition(h);
  await far();
  expect(h.device.snapshot().position[0]).toBeGreaterThan(100);
  expect(await far()).toContain('X would go past its travel limit.');
  expect(h.device.snapshot().position[0]).toBeLessThanOrEqual(limit + 1e-6);
}

async function typed(h: Harness, line: string): Promise<void> {
  await refreshPosition(h);
  expect(h.session.request({ intent: 'typedMove', line: `${line} G0 X0.05` })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.motion === null)).toBe(true);
  await h.run(500);
  expect(h.session.snapshot.notices.typed?.text).toBe('Done.');
}

it.each([['G20', 'G21', 1], ['G21', 'G20', 0]] as const)('limits read under %s and a press under %s: one move of 1 mm, and the travel limit in mm', async (readIn, pressIn, unit) => {
  const h = await homed();
  await typed(h, readIn);
  await load(h, 'G21 G90\nG1 X5 F600\nM30');
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'ready')).toBe(true);
  expect(h.session.state.values['x']?.travelUnit).toBe(1 - unit);
  expect(h.session.loadJob(null)).toEqual({ allowed: true });
  await typed(h, pressIn);
  expect(h.session.read(['unit']).allowed).toBe(true);
  await h.run(200);
  expect(h.session.state.values['unit']?.value).toBe(unit);
  for (const [axis, direction] of press) {
    if (await pressOnce(h, axis, direction) === 'refused') expect(await pressOnce(h, axis, direction), axis).toBe('moved');
  }
  await expectPastTravel(h, 150);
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

/** The work zeros this connection set and read back, by system and axis (workZeros.ts), with the simulated board. */
import { expect, it } from 'vitest';
import type { SessionState } from '../src/session/types.ts';
import { forgetWorkZeros, noteWorkZero } from '../src/session/workZeros.ts';
import { jobHarness, runUntil, start } from './jobHarness.ts';
import { passTouch, probeHarness, startProbe, untilResult } from './probeHarness.ts';
import type { Harness } from './sessionHarness.ts';

type Dev = { setMachinePosition(p: object): void; receive(b: number, realtime: boolean): unknown };

async function at(x: number, y: number, z: number): Promise<Harness> {
  const h = await jobHarness({ rxm: 1 });
  (h.device as unknown as Dev).setMachinePosition({ x, y, z });
  await h.run(3000);
  return h;
}

async function zero(h: Harness, ...axes: ('x' | 'y' | 'z')[]) {
  expect(h.session.request({ intent: 'setWorkZero', axes }).allowed).toBe(true);
  await h.run(2500);
}

const zeros = (h: Harness) => h.session.snapshot.notices.workZeros;

it('one axis is one axis, and it counts only once the board has read it back', async () => {
  const h = await at(50, 40, 30);
  expect(zeros(h)).toBeUndefined();
  expect(h.session.request({ intent: 'setWorkZero', axes: ['x'] }).allowed).toBe(true);
  await h.run(1);
  expect(zeros(h)).toBeUndefined();
  await h.run(2500);
  expect(zeros(h)).toEqual({ 1: { x: 50 } });
  await zero(h, 'y');
  await zero(h, 'z');
  expect(zeros(h)).toEqual({ 1: { x: 50, y: 40, z: 30 } });
});

it('each system has its own', async () => {
  const h = await at(50, 40, 30);
  await zero(h, 'x', 'y', 'z');
  expect(h.session.request({ intent: 'selectCoordSystem', system: 2 }).allowed).toBe(true);
  await h.run(2500);
  await zero(h, 'z');
  expect(zeros(h)).toEqual({ 1: { x: 50, y: 40, z: 30 }, 2: { z: 30 } });
});

it('a reset ends them for good', async () => {
  const h = await at(50, 40, 30);
  await zero(h, 'x', 'y', 'z');
  h.device.receive(0x18, false);
  await h.run(4000);
  expect(zeros(h)).toBeUndefined();
  h.session.request({ intent: 'ackFault' });
  await h.run(5000);
  // After a restart only homing or Set position ends the question (positionCount.ts).
  expect(h.session.request({ intent: 'setMachinePosition', axes: ['x', 'y', 'z'] }).allowed).toBe(true);
  await h.run(5000);
  expect(h.session.snapshot.overlays).toEqual([]);
  expect(zeros(h)).toBeUndefined();
});

it('a machine position set by hand ends the axes it moved', async () => {
  const h = await at(50, 40, 30);
  await zero(h, 'x', 'y', 'z');
  expect(h.session.request({ intent: 'setMachinePosition', axes: ['z'] }).allowed).toBe(true);
  await h.run(3000);
  expect(zeros(h)).toEqual({ 1: { x: 50, y: 40 } });
});

it('a job that runs to its end leaves them', async () => {
  const h = await at(5, 5, 5);
  await zero(h, 'x', 'y', 'z');
  await start(h, 'G21 G90 G54\nG0 X1\nM30\n');
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'done')).toBe(true);
  expect(zeros(h)).toEqual({ 1: { x: 5, y: 5, z: 5 } });
});

it('a probed Z counts as Z zeroed in the system it wrote', async () => {
  const h = await probeHarness();
  await passTouch(h);
  startProbe(h);
  await untilResult(h);
  expect(h.session.snapshot.probeZ.outcome?.kind).toBe('contactZeroSet');
  const ofs = h.session.snapshot.values['ofs']?.value as { z: number };
  expect(zeros(h)).toEqual({ 1: { z: ofs.z } });
});

it('homing X and Y ends those two', () => {
  const t = { s: { notices: { adviseEstop: false, workZeros: { 1: { x: 1, y: 2, z: 3 }, 2: { x: 4 } } } } as unknown as SessionState, set(p: Partial<SessionState>) { this.s = { ...this.s, ...p }; } };
  forgetWorkZeros(t, ['x', 'y', 'a']);
  expect(t.s.notices.workZeros).toEqual({ 1: { z: 3 } });
  forgetWorkZeros(t);
  expect(t.s.notices).toEqual({ adviseEstop: false });
  noteWorkZero(t, { system: 1, axes: ['a'] }, { value: { x: 1, y: 2, z: 3 }, status: 0, at: 1 });
  expect(t.s.notices.workZeros).toBeUndefined();
});

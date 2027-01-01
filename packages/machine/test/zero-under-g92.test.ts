/**
 * A zero set at a tool change while a G92 stands on its axis is right only as long as that G92 stands (SAFETY H68, H74).
 * Once the G92 is gone the zero is another place on the machine, by as much as the shift: it is open then, as after a
 * restart, until it is set again.
 */
import { describe, expect, it } from 'vitest';
import { mergedRecords, zeroRecord, type SessionIntent } from '../src/index.ts';
import { countBroken, homedBySwitch, workZeroSet } from '../src/session/positionCount.ts';
import type { ReadValue, SessionState } from '../src/session/types.ts';
import { underG92 } from '../src/session/shiftedZeros.ts';
import { withShiftedZeros } from '../src/session/zeroUnderG92.ts';
import { LOST_MS, loseOne } from './droppedPressHarness.ts';
import { confirmFor, EN_APPROVED, JOBS_RELEASE, load, runUntil, start } from './jobHarness.ts';
import { again, pulled } from './restartHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const STOP = { intent: 'stopJob' } as const;
const GO = { intent: 'goToZero', axes: ['z'], safeZ: 0 } as const;
const AGAIN = { allowed: false, reason: 'Set Z zero again.' };
const NEXT = 'G21 G90\nG1 Z0 F600\nM30';
const z = (h: Harness) => h.device.snapshot().position[2] as number;
const opened = (h: Harness) => h.session.snapshot.positionCount.zeros;
const notice = (h: Harness) => h.session.snapshot.notices.change;

async function press(h: Harness, request: SessionIntent, ms = 3000): Promise<void> {
  expect(h.session.request(request)).toEqual({ allowed: true });
  await h.run(ms);
}

/** The job stands at its first tool change, after `before`. */
async function atChange(before: readonly string[], after: readonly string[] = ['G1 X5 F600']): Promise<Harness> {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  for (const byte of new TextEncoder().encode('G10 L2 P1 X3 Y2 Z-5\n')) h.device.receive(byte, false);
  await h.run(500);
  void h.session.connect(PORT);
  await h.run(4000);
  await start(h, ['G21 G90', 'G0 X2 Y2', ...before, 'T2 M6', ...after, 'M30'].join('\n'));
  expect(await runUntil(h, () => h.session.state.job?.phase === 'toolChange', 30_000)).toBe(true);
  await h.run(1000);
  return h;
}

async function zeroed(before: readonly string[] = ['G92 Z2'], after?: readonly string[]): Promise<Harness> {
  const h = await atChange(before, after);
  await press(h, { intent: 'setWorkZero', axes: ['z'] });
  expect(notice(h)).toMatchObject({ kind: 'done', text: expect.stringContaining('Work zero set for Z') });
  return h;
}

async function goOn(h: Harness): Promise<unknown> {
  const answer = h.session.resumeChecked({ intent: 'resume' });
  await h.run(5);
  return answer;
}

async function resume(h: Harness): Promise<void> {
  expect(await goOn(h)).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 30_000)).toBe(true);
  await h.run(3000);
}

const ENDS: readonly (readonly [string, (h: Harness) => Promise<void>])[] = [
  ['Stop job', (h) => press(h, STOP, 6000)],
  ['the M30 of the job', resume],
];

describe.each(ENDS)('after %s', (_name, end) => {
  it('the zero is open: Start and Go to zero are refused, and the notice no longer says that it is set', async () => {
    const h = await zeroed();
    await end(h);
    expect(opened(h)).toEqual({ 1: { z: 'g92' } });
    expect(notice(h)).toBeUndefined();
    expect(h.session.request(GO)).toMatchObject(AGAIN);
    await load(h, NEXT);
    expect(h.session.startJob([], confirmFor(h))).toMatchObject(AGAIN);
    expect(h.session.snapshot.positionCount.start).toMatchObject({ text: AGAIN.reason, systems: [1], axes: ['z'] });
  });

  it('set again, the next file is cut at it', async () => {
    const h = await zeroed();
    await end(h);
    await press(h, { intent: 'setWorkZero', axes: ['z'] });
    const touched = z(h);
    expect(opened(h)).toEqual({});
    await start(h, NEXT);
    expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 30_000)).toBe(true);
    expect(z(h)).toBeCloseTo(touched, 3);
  });

  it('a file that uses only X and Y starts', async () => {
    const h = await zeroed();
    await end(h);
    await load(h, 'G21 G90\nG1 X1 F600\nM30');
    expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
  });

  it.each([
    ['no G92', []],
    ['a G92 on another axis', ['G92 X0.5']],
    ['a G92 that leaves Z as it was', ['G92 Z5']],
  ])('%s: nothing is open', async (_label, before) => {
    const h = await zeroed(before);
    await end(h);
    expect(opened(h)).toEqual({});
    await load(h, NEXT);
    expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
  });
});

it('Resume at the same tool change goes on as before', async () => {
  const h = await zeroed();
  expect(opened(h)).toEqual({});
  await resume(h);
});

it('homing by the switches does not bring it back after a restart: its G92 is gone', () => {
  const t = {
    s: { ...state(read({ x: 0, y: 0, z: 2 })), positionCount: { zeros: {}, switchZeros: {}, frame: ['y', 'z'] as const } } as SessionState,
    set(patch: Partial<SessionState>) { t.s = { ...t.s, ...patch }; },
  };
  workZeroSet(t, { system: 1, axes: ['y', 'z'] });
  expect(t.s.positionCount).toMatchObject({ switchZeros: { 1: { y: true } }, shifted: { 1: { z: 2 } } });
  countBroken(t);
  homedBySwitch(t, ['x', 'y', 'z']);
  expect(t.s.positionCount.zeros[1]).toEqual({ x: 'restart', z: 'restart' });
});

it('a zero whose read-back never came may have been taken under the G92: after the job it is open', async () => {
  const h = await atChange(['G92 Z2']);
  const lost = loseOne(h, (line) => line === '{"g92":null}');
  await press(h, { intent: 'setWorkZero', axes: ['z'] }, LOST_MS);
  expect(lost.lost).toBe(true);
  expect(notice(h)).toMatchObject({ unverified: true });
  expect(opened(h)).toEqual({});
  await press(h, STOP, 6000);
  expect(opened(h)).toEqual({ 1: { z: 'g92' } });
});

it('a zero in a system that the rest of the file does not use does not stop Resume at a later tool change', async () => {
  const h = await zeroed(['G92 Z2'], ['G55', 'G0 X3', 'G92.1', 'T3 M6', 'G55', 'G1 Z1 F600']);
  expect(await goOn(h)).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.job?.toolChange?.tool === 3, 30_000)).toBe(true);
  await h.run(1000);
  await press(h, { intent: 'setWorkZero', axes: ['z'] });
  expect(opened(h)).toEqual({});
  await resume(h);
  expect(opened(h)).toEqual({ 1: { z: 'g92' } });
});

it('a new connection keeps it open, also on a page that knows it only from the record', async () => {
  const h = await zeroed();
  await press(h, STOP, 6000);
  await pulled(h);
  expect(opened(h)[1]?.z).toBe('g92');
  const { id } = h.session.state.positionCount;
  const record = zeroRecord(h.session.state.positionCount);
  expect(record.shifted).toEqual({ 1: { z: expect.any(Number) } });
  h.session.disconnect();
  await h.run(500);
  await again(h, { zeroRecords: new Map([[id as string, { ...record, zeros: {} }]]) });
  expect(opened(h)[1]?.z).toBe('g92');
});

it('a zero open in either record of two pages is open', () => {
  const record = { zeros: {}, switchZeros: {}, frame: [] };
  expect(mergedRecords({ ...record, shifted: { 1: { z: 2 } } }, { ...record, shifted: { 2: { x: null } } }).shifted).toEqual({ 1: { z: 2 }, 2: { x: null } });
  expect(mergedRecords(record, record)).not.toHaveProperty('shifted');
});

const read = (value: unknown, at = 10, status = 0) => ({ value, status, at }) as ReadValue;
function state(g92: ReadValue | undefined, more: Partial<SessionState> = {}, unit: unknown = 1): SessionState {
  const values = { unit: read(unit), ...(g92 === undefined ? {} : { g92 }) };
  return { values, job: null, positionCount: { zeros: {}, switchZeros: {}, frame: [], shifted: { 1: { z: 25.4 } } }, ...more } as unknown as SessionState;
}
const job = (phase: string, toolChange: unknown = null) => ({ job: { phase, toolChange, startedAt: 1, endedAt: null } }) as unknown as Partial<SessionState>;
const OPEN = { 1: { z: 'g92' } };

it.each<[string, SessionState, object]>([
  ['the same G92 stands', state(read({ x: 0, y: 0, z: 25.4 })), {}],
  ['the same, printed in inches', state(read({ x: 0, y: 0, z: 1 }), {}, 0), {}],
  ['another G92', state(read({ x: 0, y: 0, z: 20 })), OPEN],
  ['none', state(read({ x: 0, y: 0, z: 0 })), OPEN],
  ['not read', state(undefined), OPEN],
  ['the read was refused', state(read({ z: 25.4 }, 10, 100)), OPEN],
  ['units not read', state(read({ x: 0, y: 0, z: 25.4 }), {}, null), OPEN],
  ['read before the last job ended', state(read({ x: 0, y: 0, z: 25.4 }), { offsetsDue: 11 }), OPEN],
  ['a job runs', state(read({ x: 0, y: 0, z: 0 }), job('running')), {}],
  ['a file that is loaded and was not started', state(undefined, { job: { phase: 'ready', startedAt: null, endedAt: null } as never }), OPEN],
  ['at a tool change, in its own units', state(read({ x: 0, y: 0, z: 1 }), job('toolChange', { units: 0 })), {}],
  ['at a tool change, another G92', state(read({ x: 0, y: 0, z: 0 }), job('toolChange', { units: 1 })), OPEN],
  ['at a tool change, where another system was zeroed', state(read({ x: 0, y: 0, z: 0 }), job('toolChange', { units: 1, zeroed: 2 })), {}],
  ['at a tool change, not read: Resume refuses that itself', state(undefined, job('toolChange', { units: 1 })), {}],
  ['a restart before it stays the reason', state(undefined, { positionCount: { zeros: { 1: { z: 'restart' } }, switchZeros: {}, frame: [], shifted: { 1: { z: 2 } } } as never }), { 1: { z: 'restart' } }],
])('what is open: %s', (_label, s, open) => {
  expect(withShiftedZeros(s)).toEqual(open);
});

it('a G92 in units that are not known is kept as one that cannot be compared', () => {
  const s = state(read({ x: 0, y: 0, z: 2 }), {}, null);
  expect(underG92(s, ['y', 'z'])).toEqual({ z: null });
  const kept = { ...s.positionCount, shifted: { 1: { z: null } } };
  expect(withShiftedZeros({ ...state(read({ x: 0, y: 0, z: 2 })), positionCount: kept })).toEqual(OPEN);
});

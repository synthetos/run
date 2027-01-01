/**
 * A zero set at a tool change while a G92 stands on its axis is right only as long as that G92 stands (SAFETY H68, H74).
 * It is open as soon as the job has ended, in any way and whatever the G92 reads then, until it is set again: also with
 * the G92 still on the board, the next file may take it away or set another.
 */
import { describe, expect, it } from 'vitest';
import type { TinyGEdgeNextModel } from '@synthetos/testkit';
import { mergedRecords, zeroRecord, type SessionIntent, type ZeroRecord } from '../src/index.ts';
import { countBroken, homedBySwitch, workZeroSet } from '../src/session/positionCount.ts';
import type { ReadValue, SessionState } from '../src/session/types.ts';
import { withShiftedZeros } from '../src/session/zeroUnderG92.ts';
import { LOST_MS, loseOne } from './droppedPressHarness.ts';
import { confirmFor, EN_APPROVED, JOBS_RELEASE, load, runUntil, start } from './jobHarness.ts';
import { passTouch, probeHarness, startProbe, untilResult } from './probeHarness.ts';
import { acknowledged, again, pulled } from './restartHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const STOP = { intent: 'stopJob' } as const;
const GO = { intent: 'goToZero', axes: ['z'], safeZ: 0 } as const;
const SET_Z = { intent: 'setWorkZero', axes: ['z'] } as const;
const AGAIN = { allowed: false, reason: 'Set Z zero again.' };
const OPEN = { 1: { z: 'g92' } };
const NEXT = 'G21 G90\nG1 Z0 F600\nM30';
const G92_LINE = /^G92\.1/;
const z = (h: Harness) => h.device.snapshot().position[2] as number;
const opened = (h: Harness) => h.session.snapshot.positionCount.zeros;
const notice = (h: Harness) => h.session.snapshot.notices.change;
const g92 = (h: Harness) => h.session.state.values['g92']?.value;

async function press(h: Harness, request: SessionIntent, ms = 3000): Promise<void> {
  expect(h.session.request(request)).toEqual({ allowed: true });
  await h.run(ms);
}

/** The job stands at its first tool change, after `before`. */
async function atChange(before: readonly string[], after?: readonly string[]): Promise<Harness> {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  for (const byte of new TextEncoder().encode('G10 L2 P1 X3 Y2 Z-5\n')) h.device.receive(byte, false);
  await h.run(500);
  void h.session.connect(PORT);
  await h.run(4000);
  await toChange(h, before, after);
  return h;
}

async function toChange(h: Harness, before: readonly string[], after: readonly string[] = ['G1 X5 F600']): Promise<void> {
  await start(h, ['G21 G90', 'G0 X2 Y2', ...before, 'T2 M6', ...after, 'M30'].join('\n'));
  expect(await runUntil(h, () => h.session.state.job?.phase === 'toolChange', 30_000)).toBe(true);
  await h.run(1000);
}

async function zeroed(before: readonly string[] = ['G92 Z2'], after?: readonly string[]): Promise<Harness> {
  const h = await atChange(before, after);
  await press(h, SET_Z);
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

async function startOf(h: Harness, file: string): Promise<unknown> {
  await load(h, file);
  return h.session.startJob([], confirmFor(h));
}

const ENDS: readonly (readonly [string, (h: Harness) => Promise<void>])[] = [
  ['Stop job', (h) => press(h, STOP, 6000)],
  ['the M30 of the job', resume],
];

describe.each(ENDS)('after %s', (_name, end) => {
  it('the zero is open: Start and Go to zero are refused, and the notice no longer says that it is set', async () => {
    const h = await zeroed();
    await end(h);
    expect(opened(h)).toEqual(OPEN);
    expect(notice(h)).toBeUndefined();
    expect(h.session.request(GO)).toMatchObject(AGAIN);
    expect(await startOf(h, NEXT)).toMatchObject(AGAIN);
    expect(h.session.snapshot.positionCount.start).toMatchObject({ text: AGAIN.reason, systems: [1], axes: ['z'] });
  });

  it('set again, the next file is cut at it', async () => {
    const h = await zeroed();
    await end(h);
    await press(h, SET_Z);
    const touched = z(h);
    expect(opened(h)).toEqual({});
    await start(h, NEXT);
    expect(await runUntil(h, () => h.session.state.job?.phase === 'done', 30_000)).toBe(true);
    expect(z(h)).toBeCloseTo(touched, 3);
  });

  it.each([['only X and Y', 'G21 G90\nG1 X1 F600\nM30'], ['another system', 'G21 G90\nG55\nG1 Z1 F600\nM30']])('a file that uses %s starts', async (_label, file) => {
    const h = await zeroed();
    await end(h);
    expect(await startOf(h, file)).toEqual({ allowed: true });
  });

  it.each([
    ['no G92', []],
    ['a G92 on another axis', ['G92 X0.5']],
    ['a G92 that leaves Z as it was', ['G92 Z5']],
  ])('%s: nothing is open', async (_label, before) => {
    const h = await zeroed(before);
    await end(h);
    expect(opened(h)).toEqual({});
    expect(await startOf(h, NEXT)).toEqual({ allowed: true });
  });
});

describe('the G92.1 after Stop job does not do it', () => {
  it.each<[string, (h: Harness) => void]>([
    ['refused', (h) => (h.device as TinyGEdgeNextModel).injectRefusal(G92_LINE, 106, 1)],
    ['lost', (h) => { loseOne(h, (line) => G92_LINE.test(line)); }],
  ])('%s: the G92 still stands, and a file with its own G92.1 or G92 does not start', async (_label, fail) => {
    const h = await zeroed();
    fail(h);
    await press(h, STOP, 12_000);
    expect(g92(h)).not.toMatchObject({ z: 0 });
    expect(opened(h)).toEqual(OPEN);
    expect(await startOf(h, 'G21 G90\nG92.1\nG1 Z0 F600\nM30')).toMatchObject(AGAIN);
    expect(await startOf(h, 'G21 G90\nG1 Z0 F600\nG92 Z3\nG1 Z1\nM30')).toMatchObject(AGAIN);
  });
});

it('the file sets another G92 after the tool change: open too', async () => {
  const h = await zeroed(['G92 Z2'], ['G1 Z4 F600', 'G92 Z7', 'G1 X6']);
  await resume(h);
  expect(opened(h)).toEqual(OPEN);
});

it('the G92 is set by the file itself, and the board had none at Start: the read after the zero decides', async () => {
  const h = await atChange(['G92 Z2']);
  expect(h.session.state.job?.startValues?.['g92']?.value).toMatchObject({ z: 0 });
  await press(h, SET_Z);
  expect(h.session.state.positionCount.shifted).toEqual({ 1: { z: true } });
});

it('Resume at the same tool change goes on as before', async () => {
  const h = await zeroed();
  expect(opened(h)).toEqual({});
  await resume(h);
});

it('only the system that was zeroed is open, also when it is not the one that is active at the stop', async () => {
  const h = await atChange(['G92 Z2'], ['G55', 'G1 Z1 F600']);
  await press(h, SET_Z);
  await press(h, STOP, 6000);
  expect(opened(h)).toEqual({ 2: { z: 'g92' } });
  expect(await startOf(h, NEXT)).toEqual({ allowed: true });
});

it('a zero in the system of a later tool change leaves the first one open', async () => {
  const h = await zeroed(['G92 Z2'], ['G55', 'G0 X3', 'G92.1', 'T3 M6', 'G55', 'G1 Z1 F600']);
  expect(await goOn(h)).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.job?.toolChange?.tool === 3, 30_000)).toBe(true);
  await h.run(1000);
  await press(h, SET_Z);
  expect(opened(h)).toEqual({});
  await resume(h);
  expect(opened(h)).toEqual(OPEN);
});

describe('the zero went out, and what became of it is not known', () => {
  it('its read-back never came', async () => {
    const h = await atChange(['G92 Z2']);
    const lost = loseOne(h, (line) => line === '{"g92":null}');
    await press(h, SET_Z, LOST_MS);
    expect(lost.lost).toBe(true);
    expect(notice(h)).toMatchObject({ unverified: true });
    await press(h, STOP, 6000);
    expect(opened(h)).toEqual(OPEN);
  });

  it('the connection was lost before its answer', async () => {
    const h = await atChange(['G92 Z2']);
    expect(h.session.request(SET_Z)).toEqual({ allowed: true });
    await h.run(1);
    await pulled(h);
    expect(opened(h)[1]?.z).toBe('g92');
  });
});

describe('the zero was not written: the one before it still counts', () => {
  it('the board refused it', async () => {
    const h = await atChange(['G92 Z2']);
    (h.device as TinyGEdgeNextModel).injectRefusal(/^G10/, 106, 1);
    await press(h, SET_Z);
    expect(notice(h)).toMatchObject({ kind: 'refused' });
    await press(h, STOP, 6000);
    expect(opened(h)).toEqual({});
  });

  it('it was not sent, because a line before it got no answer', async () => {
    const h = await atChange(['G92 Z2']);
    loseOne(h, (line) => line === '{"sys":null}');
    expect(h.session.read(['sys'])).toEqual({ allowed: true });
    await h.run(5);
    await press(h, SET_Z, LOST_MS);
    expect(notice(h)).toMatchObject({ kind: 'refused', unsent: true });
    expect(h.session.state.positionCount.shifted).toBeUndefined();
  });
});

describe('what closes it', () => {
  async function stopped(): Promise<Harness> {
    const h = await zeroed();
    await press(h, STOP, 6000);
    expect(opened(h)).toEqual(OPEN);
    return h;
  }

  it('not a zero of another axis or in another system', async () => {
    const h = await stopped();
    await press(h, { intent: 'setWorkZero', axes: ['x', 'y'] });
    await press(h, { intent: 'selectCoordSystem', system: 2 });
    await press(h, SET_Z);
    expect(opened(h)).toEqual(OPEN);
  });

  it('not a zero that was not verified', async () => {
    const h = await stopped();
    loseOne(h, (line) => line === '{"g54":null}');
    await press(h, SET_Z, LOST_MS);
    expect(notice(h)).toMatchObject({ unverified: true });
    expect(opened(h)).toEqual(OPEN);
  });

  it('Probe Z', async () => {
    const h = await probeHarness();
    await toChange(h, ['G92 Z2']);
    await press(h, SET_Z);
    await press(h, STOP, 6000);
    expect(opened(h)).toEqual(OPEN);
    await passTouch(h);
    startProbe(h);
    await untilResult(h);
    expect(opened(h)).toEqual({});
  });
});

describe('the record of the board', () => {
  it('a new connection keeps it open, also on a page that knows it only from the record', async () => {
    const h = await zeroed();
    await pulled(h);
    expect(opened(h)[1]?.z).toBe('g92');
    const { id } = h.session.state.positionCount;
    const record = zeroRecord(h.session.state.positionCount);
    expect(record.shifted).toEqual({ 1: { z: true } });
    h.session.disconnect();
    await h.run(500);
    await again(h, { zeroRecords: new Map([[id as string, { ...record, zeros: {} }]]) });
    expect(opened(h)[1]?.z).toBe('g92');
  });

  it('a reset of the board in the job leaves it open, for the restart', async () => {
    const h = await zeroed();
    h.device.receive(0x18, false);
    await h.run(6000);
    await acknowledged(h);
    expect(opened(h)[1]?.z).toBe('restart');
  });

  it('a zero open in either record of two pages is open', () => {
    const record: ZeroRecord = { zeros: {}, switchZeros: {}, frame: [] };
    expect(mergedRecords({ ...record, shifted: { 1: { z: true } } }, { ...record, shifted: { 2: { x: true } } }).shifted).toEqual({ 1: { z: true }, 2: { x: true } });
    expect(mergedRecords(record, record)).not.toHaveProperty('shifted');
  });
});

const read = (value: unknown, at = 10, status = 0) => ({ value, status, at }) as ReadValue;
const state = (more: object): SessionState => ({ values: {}, job: null, positionCount: { zeros: {}, switchZeros: {}, frame: [], shifted: { 1: { z: true } } }, ...more }) as unknown as SessionState;
/** A zero of Y and Z in G54 was read back. */
function set(values: object, more: object = {}) {
  const t = { s: state({ values, ...more }), set(patch: Partial<SessionState>) { t.s = { ...t.s, ...patch }; } };
  workZeroSet(t, { system: 1, axes: ['y', 'z'] });
  return t;
}

it.each<[string, object, object, object | undefined]>([
  ['a shift of 0', { g92: read({ x: 5, y: 0, z: 0 }) }, {}, undefined],
  ['a shift on Z', { g92: read({ x: 0, y: 0, z: 2 }) }, {}, { 1: { z: true } }],
  ['not read', {}, {}, { 1: { y: true, z: true } }],
  ['the read was refused', { g92: read({ x: 0, y: 0, z: 0 }, 10, 100) }, {}, { 1: { y: true, z: true } }],
  ['read before the last job ended', { g92: read({ x: 0, y: 0, z: 0 }) }, { offsetsDue: 11 }, { 1: { y: true, z: true } }],
])('what is kept with a zero: %s', (_label, values, more, shifted) => {
  expect(set(values, more).s.positionCount.shifted).toEqual(shifted);
});

it('homing by the switches does not bring it back after a restart', () => {
  const t = set({ g92: read({ x: 0, y: 0, z: 2 }) }, { positionCount: { zeros: {}, switchZeros: {}, frame: ['y', 'z'] } });
  expect(t.s.positionCount.switchZeros).toEqual({ 1: { y: true } });
  countBroken(t);
  homedBySwitch(t, ['x', 'y', 'z']);
  expect(t.s.positionCount.zeros[1]).toEqual({ x: 'restart', z: 'restart', a: 'restart' });
});

it.each<[string, object, object]>([
  ['no file', { job: null }, OPEN],
  ['a file that was not started', { job: { startedAt: null, endedAt: null } }, OPEN],
  ['a job runs', { job: { startedAt: 1, endedAt: null } }, {}],
  ['a job has ended', { job: { startedAt: 1, endedAt: 2 } }, OPEN],
  ['a restart stays the reason', { positionCount: { zeros: { 1: { z: 'restart' } }, shifted: { 1: { z: true } } } }, { 1: { z: 'restart' } }],
])('what is open: %s', (_label, more, open) => {
  expect(withShiftedZeros(state(more))).toEqual(open);
});

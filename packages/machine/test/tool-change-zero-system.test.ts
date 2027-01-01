/**
 * Z zero at a tool change goes to the coordinate system the file next cuts or moves Z in, not to the one active at the
 * stop (SAFETY H74). The session against the edge-next model: what counts is where the next cut goes on the machine.
 */
import { PAUSED_AT_REST, STOP_TEXT } from '@synthetos/safety';
import { describe, expect, it } from 'vitest';
import { onJobResume, type JobLayerTx } from '../src/session/job.ts';
import { noteZeroed, toolZeroView, zeroRefusal } from '../src/session/toolZero.ts';
import { DEFAULT_TIMINGS, type JobState, type SessionState } from '../src/session/types.ts';
import { loseOne } from './droppedPressHarness.ts';
import { EN_APPROVED, JOBS_RELEASE, runUntil, start, writes } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

/** G54 Z is at -10, G55 Z at -20 (machine); G55 is active when the job starts. */
const OFFSETS = ['G10 L2 P1 Z-10', 'G10 L2 P2 Z-20', 'G55'];
const CUT = (...system: string[]) => [...system, 'G0 X2 Y2', 'G0 Z1', 'G1 Z-1 F300', 'G0 Z1'];
const file = (...after: string[]) => ['G21 G90', 'T1 M6', 'S1000 M3', ...after, 'M5', 'M30'].join('\n');

function send(h: Harness, lines: readonly string[]): void {
  for (const line of lines) for (const byte of new TextEncoder().encode(`${line}\n`)) h.device.receive(byte, false);
}

/** The job at its tool change, the new tool touching the work at machine Z -5. */
async function atChange(text: string, before: readonly string[] = OFFSETS): Promise<Harness> {
  const h = harness('en', { device: { start: 'ready', rxm: 1 }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  send(h, before);
  await h.run(500);
  void h.session.connect(PORT);
  await h.run(4000);
  await start(h, text);
  expect(await runUntil(h, () => h.session.state.job?.phase === 'toolChange', 30_000)).toBe(true);
  await h.run(1000);
  expect(h.session.request({ intent: 'jog', axes: { z: -1 }, distanceMm: 5, feed: 300 })).toEqual({ allowed: true });
  await h.run(4000);
  return h;
}

async function zeroedAtChange(text: string, before?: readonly string[]): Promise<Harness> {
  const h = await atChange(text, before);
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(3000);
  return h;
}

/** Resume, then the lowest machine Z of the rest of the job. */
async function lowestCut(h: Harness): Promise<number> {
  expect(await h.session.resumeChecked({ intent: 'resume' })).toEqual({ allowed: true });
  return restOfJob(h);
}

async function restOfJob(h: Harness): Promise<number> {
  let low = Infinity;
  const over = () => ['done', 'failed', 'stopped'].includes(h.session.state.job?.phase ?? '');
  expect(await runUntil(h, () => { low = Math.min(low, h.device.snapshot().position[2] as number); return over(); }, 60_000)).toBe(true);
  expect(h.session.state.job?.phase).toBe('done');
  return low;
}

const zeros = (h: Harness) => writes(h).filter((l) => l.startsWith('G10'));

const layer = (s: SessionState): JobLayerTx => {
  const t: JobLayerTx = { s, config: { release: JOBS_RELEASE, manifest: EN_APPROVED, timings: DEFAULT_TIMINGS }, set: (patch) => (t.s = { ...t.s, ...patch }), emit: () => {}, arm: () => {}, cancel: () => {} };
  return t;
};

describe('the zero counts for the next cut', () => {
  it.each([
    { label: 'in G54, G55 active at the stop', after: CUT('G54'), before: OFFSETS, line: 'G10 L20 P1 Z0' },
    { label: 'in the active system', after: CUT('G55'), before: OFFSETS, line: 'G10 L20 P2 Z0' },
    { label: 'in a file that never names a system: the one active when the job started', after: CUT(), before: OFFSETS, line: 'G10 L20 P2 Z0' },
    { label: 'in G54 with G92 in force at the stop (2 mm lower)', after: CUT('G54'), before: [...OFFSETS, 'G92 Z22'], line: 'G10 L20 P1 Z0' },
  ])('$label', async ({ after, before, line }) => {
    const h = await zeroedAtChange(file(...after), before);
    expect(await lowestCut(h)).toBeCloseTo(-6, 0);
    expect(zeros(h)).toEqual([line]);
  });

  it('no line before the next tool change moves Z: the active system', async () => {
    const h = await zeroedAtChange(file('G54', 'G0 X2', 'G55', 'T2 M6', ...CUT('G54')));
    expect(zeros(h)).toEqual(['G10 L20 P2 Z0']);
  });

  it('noted as this connection\'s zero (workZeros.ts) only in the active system: `ofs` holds no other one', async () => {
    expect((await zeroedAtChange(file(...CUT('G55')))).session.snapshot.notices.workZeros).toEqual({ 2: { z: -5 } });
    expect((await zeroedAtChange(file(...CUT('G54')))).session.snapshot.notices.workZeros).toBeUndefined();
  });
});

describe('more than one system before the next tool change', () => {
  it('refused at the press, with nothing changed on the board', async () => {
    const h = await atChange(file(...CUT('G55'), ...CUT('G54')));
    const refusal = "The file uses G55 and G54 after this tool change, so Z can't be zeroed here.";
    expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toMatchObject({ allowed: false, reason: refusal });
    await h.run(2000);
    expect(zeros(h)).toEqual([]);
    expect(h.session.snapshot.job?.toolChange?.zero).toEqual({ system: null, work: null, offset: null, refusal });
    // Not zeroed: the job can still go on with the tool as it is.
    expect(await h.session.resumeChecked({ intent: 'resume' })).toEqual({ allowed: true });
  });

  it('three are named with commas; after the change nothing is refused', async () => {
    const h = await atChange(file(...CUT('G54'), ...CUT('G55'), ...CUT('G56')));
    expect(zeroRefusal(h.session.state)).toContain('uses G54, G55 and G56 after');
    expect(zeroRefusal({ ...h.session.state, job: { ...(h.session.state.job as JobState), phase: 'running' } })).toBeNull();
  });

  it('Resume is refused when a line cuts in another system than the one zeroed', async () => {
    const { session: { state } } = await zeroedAtChange(file(...CUT('G54')));
    const job = state.job as JobState;
    const t = layer({ ...state, job: { ...job, toolChange: { ...(job.toolChange as NonNullable<JobState['toolChange']>), zSystems: ['G54', 'G55'] } } });
    expect(onJobResume(t, { intent: 'resume' }, 99_999)).toMatchObject({ allowed: false, reason: expect.stringContaining('the file uses G55 after it') });
  });
});

describe('what the page is told', () => {
  it('the position in the system the zero goes to, before and after the zero', async () => {
    const h = await atChange(file(...CUT('G54')));
    const zero = () => h.session.snapshot.job?.toolChange?.zero;
    const done = () => h.session.snapshot.job?.toolChange?.zeroed;
    expect(done()).toBeUndefined();
    expect(h.session.state.live.pos.z).toBeCloseTo(15, 3); // in G55
    expect(zero()).toMatchObject({ system: 'G54', work: { x: 0, y: 0, z: 5 }, offset: { z: -10 }, refusal: null });
    h.session.request({ intent: 'setWorkZero', axes: ['z'] });
    // Sent is not done: only the read-back is.
    expect(done()).toBeUndefined();
    await h.run(3000);
    expect(done()).toBe(true);
    expect(h.session.state.notices.change?.kind).toBe('done');
    // The total offset read back is the active system's: not the point that was zeroed.
    expect(h.session.state.notices.change?.workZero).toBeUndefined();
    expect(zero()).toMatchObject({ system: 'G54', work: { z: 0 }, offset: { z: -5 } });
  });

  it('in the active system there is nothing to tell', async () => {
    const h = await atChange(file(...CUT('G55')));
    expect(h.session.snapshot.job?.toolChange?.zero).toBeNull();
  });

  it('no number that was not read at this stop', async () => {
    const { session: { state } } = await atChange(file(...CUT('G54')));
    const without = (patch: Partial<SessionState>) => toolZeroView({ ...state, ...patch });
    const values = (token: string, value: unknown) => ({ values: { ...state.values, [token]: value } as SessionState['values'] });
    const g54 = state.values['g54'] as NonNullable<SessionState['values'][string]>;
    const none = { system: 'G54', work: null, offset: null, refusal: null };
    expect(without(values('g54', undefined))).toEqual(none);
    expect(without(values('g54', { ...g54, status: 100 }))).toEqual(none);
    expect(without(values('g54', { ...g54, at: state.job?.toolChange?.stoppedAt }))).toEqual(none);
    expect(without(values('g55', undefined))).toMatchObject({ work: null, offset: { z: -10 } });
    expect(without({ live: { ...state.live, coor: undefined } as never })).toMatchObject({ system: 'G54', work: null, offset: { z: -10 } });
    // An axis the offset does not hold has no number.
    expect(without(values('g54', { ...g54, value: { z: -10 } }))?.work).toEqual({ z: 5 });
  });
});

describe('"Z was zeroed here" is for that stop only', () => {
  const TEXT = file(...CUT('G54'));
  const change = (h: Harness) => h.session.snapshot.job?.toolChange;
  const atTool = (h: Harness, tool: number) => runUntil(h, () => h.session.snapshot.job?.phase === 'toolChange' && change(h)?.tool === tool);

  it('the second tool change of a job starts without it', async () => {
    const h = await zeroedAtChange(file(...CUT('G54'), 'M5', 'T2 M6', 'S1000 M3', ...CUT('G54')));
    expect(change(h)).toMatchObject({ tool: 1, zeroed: true });
    const answer = h.session.resumeChecked({ intent: 'resume' });
    await h.run(5);
    expect(await answer).toEqual({ allowed: true });
    expect(await atTool(h, 2)).toBe(true);
    await h.run(1000);
    expect(change(h)?.zeroed).toBeUndefined();
  });

  it('after Stop job the same file starts without it', async () => {
    const h = await zeroedAtChange(TEXT);
    expect(change(h)?.zeroed).toBe(true);
    expect(h.session.request({ intent: 'stopJob' })).toEqual({ allowed: true });
    await h.run(12_000);
    expect(h.session.snapshot.job?.phase).toBe('stopped');
    await start(h, TEXT);
    expect(await atTool(h, 1)).toBe(true);
    await h.run(1000);
    expect(change(h)?.zeroed).toBeUndefined();
  });

  it('after a reset of the board the same file starts without it', async () => {
    const h = await zeroedAtChange(TEXT);
    expect(change(h)?.zeroed).toBe(true);
    h.device.receive(0x18, false);
    await h.run(4000);
    expect(h.session.snapshot.job?.phase).toBe('failed');
    h.session.request({ intent: 'ackFault' });
    await h.run(5000);
    expect(h.session.request({ intent: 'setMachinePosition', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
    await h.run(5000);
    expect(h.session.snapshot.overlays).toEqual([]);
    // After a restart the zeros are set again before Start.
    expect(h.session.request({ intent: 'setWorkZero', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
    await h.run(3000);
    await start(h, TEXT);
    expect(await atTool(h, 1)).toBe(true);
    await h.run(1000);
    expect(change(h)?.zeroed).toBeUndefined();
  });
});

it('a zero the board never got is not called done: no number, no Resume, and the next press works', async () => {
  // At the touch G55, the active system, reads 0 already: that says nothing about G54.
  const h = await atChange(file(...CUT('G54')), ['G10 L2 P1 Z-10', 'G10 L2 P2 Z-5', 'G55']);
  expect(h.session.state.live.pos.z).toBeCloseTo(0, 3);
  const lost = loseOne(h, (line) => line.startsWith('G10'));
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.notices.change?.kind === 'failed', 20_000)).toBe(true);
  expect(lost.lost).toBe(true);
  expect(h.session.state.notices.change).toMatchObject({ unverified: true, text: 'Position not verified.' });
  await h.run(1000);
  expect(h.session.snapshot.job?.toolChange?.zero).toEqual({ system: 'G54', work: null, offset: null, refusal: null });
  expect(await h.session.resumeChecked({ intent: 'resume' })).toMatchObject({ allowed: false, reason: NOT_VERIFIED });
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(3000);
  expect(h.session.state.notices.change?.kind).toBe('done');
  expect(await lowestCut(h)).toBeCloseTo(-6, 0);
});

const NOT_VERIFIED = 'Position not verified. Set Z zero again or stop the job.';

it.each(['G54', 'G55'])('%s: a zero that was lost is not proven by another read of that offset (TZ-4)', async (system) => {
  const h = await atChange(file(...CUT(system)));
  loseOne(h, (line) => line.startsWith('G10'));
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.notices.change?.kind === 'failed', 20_000)).toBe(true);
  await h.run(1000);
  // A read typed while a jog runs.
  const token = system.toLowerCase();
  const failedAt = h.clock.now();
  expect(h.session.request({ intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 300 })).toEqual({ allowed: true });
  expect(h.session.read([token])).toEqual({ allowed: true });
  await h.run(3000);
  expect(h.session.state.values[token]).toMatchObject({ status: 0 });
  expect(h.session.state.values[token]?.at).toBeGreaterThan(failedAt);
  expect(await h.session.resumeChecked({ intent: 'resume' })).toMatchObject({ allowed: false, reason: NOT_VERIFIED });
  expect(h.session.request({ intent: 'jog', axes: { z: -1 }, distanceMm: 1, feed: 300 })).toEqual({ allowed: true });
  await h.run(3000);
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(3000);
  expect(await lowestCut(h)).toBeCloseTo(-6, 0);
});

it('a second zero that is lost takes the proof of the first one away', async () => {
  const h = await zeroedAtChange(file(...CUT('G55')));
  loseOne(h, (line) => line.startsWith('G10'));
  expect(h.session.request({ intent: 'jog', axes: { z: -1 }, distanceMm: 1, feed: 300 })).toEqual({ allowed: true });
  await h.run(3000);
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
  expect(await runUntil(h, () => h.session.state.notices.change?.kind === 'failed', 20_000)).toBe(true);
  await h.run(1000);
  expect(h.session.read(['g55'])).toEqual({ allowed: true });
  await h.run(1000);
  expect(await h.session.resumeChecked({ intent: 'resume' })).toMatchObject({ allowed: false, reason: NOT_VERIFIED });
});

describe('Pause while the zero is under way (TZ-1)', () => {
  /** Zero, then Pause `wait` ms later, and everything that follows from both. */
  async function pausedZero(system: string, wait: number, lost: boolean): Promise<Harness> {
    const h = await atChange(file(...CUT(system)));
    if (lost) loseOne(h, (line) => line.startsWith('G10'));
    expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
    await h.run(wait);
    expect(h.session.request({ intent: 'feedhold' })).toEqual({ allowed: true });
    await h.run(8000);
    expect(h.session.state).toMatchObject({ motion: null, job: { phase: 'toolChange' } });
    // TW-1: the zero may have gone out. At once its Pause is the session's own; later the board is at rest already.
    const said = h.session.state.notices.motion?.text;
    expect(said).not.toBe(STOP_TEXT.pausedIdle);
    if (wait === 0) expect(said).toBe(PAUSED_AT_REST);
    return h;
  }
  const MOMENTS = ['G54', 'G55'].flatMap((system) => [0, 1, 3, 8, 15, 25, 40, 80, 150, 250].map((wait) => ({ system, wait })));

  it.each(MOMENTS)('$system, Pause after $wait ms: read back, and the job cuts with the new zero or not at all', async ({ system, wait }) => {
    const h = await pausedZero(system, wait, false);
    expect(h.session.state.notices.change?.kind).not.toBe('pending');
    const done = h.session.state.notices.change?.kind === 'done';
    const resumed = await h.session.resumeChecked({ intent: 'resume' });
    expect(resumed.allowed).toBe(done);
    if (!done) expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
    await h.run(done ? 0 : 3000);
    if (!done) expect(await h.session.resumeChecked({ intent: 'resume' })).toEqual({ allowed: true });
    expect(await restOfJob(h)).toBeCloseTo(-6, 0);
  });

  it.each(MOMENTS)('$system, Pause after $wait ms and the zero lost: no Resume before a zero that was read back', async ({ system, wait }) => {
    const h = await pausedZero(system, wait, true);
    expect(h.session.state.notices.change).toMatchObject({ unverified: true, text: 'Position not verified.' });
    expect(await h.session.resumeChecked({ intent: 'resume' })).toMatchObject({ allowed: false, reason: NOT_VERIFIED });
    expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
    await h.run(3000);
    expect(await lowestCut(h)).toBeCloseTo(-6, 0);
  });
});

it.each([{ intent: 'stopJob' }, { intent: 'spindleOffNow' }] as const)('$intent while the zero is under way: the job ends, and the zero is read back after the stop', async (stop) => {
  const h = await atChange(file(...CUT('G55')));
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(3);
  const from = writes(h).length;
  expect(h.session.request(stop)).toEqual({ allowed: true });
  await h.run(12_000);
  const sent = writes(h).slice(from);
  expect(sent[0]).toBe('!');
  expect(sent.indexOf('M5')).toBeGreaterThan(0);
  expect(sent.indexOf('{"g55":null}')).toBeGreaterThan(sent.indexOf('M9'));
  expect(h.session.state.notices.change).toMatchObject({ kind: 'done' });
  expect(h.session.state).toMatchObject({ motion: null, queue: [], overlays: [], job: { phase: 'stopped' } });
});

it('only a zero at a tool change is noted', async () => {
  const { session: { state } } = await atChange(file(...CUT('G54')));
  const job = state.job as JobState;
  for (const s of [{ ...state, job: null }, { ...state, job: { ...job, phase: 'ready' as const } }, { ...state, job: { ...job, toolChange: null } }]) {
    const t = layer(s);
    noteZeroed(t, 1);
    expect(t.s).toBe(s);
  }
  const t = layer(state);
  noteZeroed(t, 1);
  expect(t.s.job?.toolChange?.zeroed).toBe(1);
});

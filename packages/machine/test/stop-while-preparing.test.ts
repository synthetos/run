/**
 * Stop job between Start and the first line of the file. It ends everything: M5 and M9 go out as in any full stop, and
 * no line that still waits its turn may hold it up. Found in review, 2026-12-31: a waiting `{"rt":{"job":1}}` is not
 * allowed while a job stops and stayed at the head of the queue (no `%`, M5 or M9), and a stop during the check or
 * during the line-mode write sent no M5 and M9 at all.
 */
import { STOP_TEXT } from '@synthetos/safety';
import type { TinyGModelOptions } from '@synthetos/testkit';
import { describe, expect, it } from 'vitest';
import { reduce, type JobState, type SessionState } from '../src/index.ts';
import { clearFlagAfterStop } from '../src/session/job/runtime.ts';
import { DEFAULT_TIMINGS } from '../src/session/types.ts';
import { EN_APPROVED, JOBS_RELEASE, jobHarness, jobLines, runUntil, start, writes, zigzag } from './jobHarness.ts';
import { model, ready, tx, withJob } from './jobLayerHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const FILE = 'G90 G17\nG1 X20 F600\nG1 X0\nM30';
const RT: TinyGModelOptions = { feedLimit: true, jobFlag: true };
const JOB_ON = '{"rt":{"job":1}}';
const JOB_OFF = '{"rt":{"job":0}}';

/** A connected idle board on which the spindle and the coolant are already on, and which works in inches. */
async function turning(device: TinyGModelOptions = RT): Promise<Harness> {
  const h = harness('en', { device: { start: 'ready', rxm: 0, ...device }, session: { manifest: EN_APPROVED, release: { ...JOBS_RELEASE, settings: true, flash: true } } });
  for (const line of ['G20', 'M3 S1000', 'M8']) for (const b of new TextEncoder().encode(`${line}\n`)) h.device.receive(b, false);
  await h.run(500);
  void h.session.connect(PORT);
  await h.run(3000);
  expect(h.device.snapshot()).toMatchObject({ spindle: 'cw', coolant: { flood: true } });
  return h;
}

const state = (h: Harness) => h.session.state;
const queued = (h: Harness, purpose: string) => state(h).queue.some((q) => q.purpose === purpose);
const owed = (h: Harness, purpose: string) => state(h).writing?.purpose === purpose || state(h).expected.some((q) => q.purpose === purpose);
const modesLine = (h: Harness) => [state(h).writing, ...state(h).expected].some((q) => q?.intent === 'jobModes');
const step = (h: Harness) => state(h).rxm.step?.kind;

const PLACES: Readonly<Record<string, (h: Harness) => boolean>> = {
  'as Start is pressed': () => true,
  'while the board is read': (h) => state(h).job?.phase === 'checking' && queued(h, 'jobPrep') && writes(h).at(-1) === '{"coor":null}',
  'at the last read of the check': (h) => state(h).job?.phase === 'checking' && !queued(h, 'jobPrep') && owed(h, 'jobPrep'),
  'while the file is checked': (h) => state(h).job?.check !== undefined,
  'at the line that sets the modes': modesLine,
  'at the line-mode read': (h) => step(h) === 'read',
  'at the line-mode write': (h) => step(h) === 'write',
  'at the line-mode read-back': (h) => step(h) === 'readback',
  'with all rt lines waiting': (h) => queued(h, 'jobRuntime'),
  'with the job flag waiting': (h) => state(h).queue.some((q) => q.line === JOB_ON),
  'at the job flag': (h) => [state(h).writing, ...state(h).expected].some((q) => q?.line === JOB_ON),
  'after the job flag': (h) => model(h).jobFlag === 1 && !owed(h, 'jobRuntime'),
};

/** Everything a full stop leaves behind, on the board and in the session. */
function expectStopped(h: Harness, from: number): void {
  const sent = writes(h).slice(from);
  expect(sent.filter((w) => /^(?:M|G90)/.test(w)).map((w) => w.split(' ')[0])).toEqual(['M5', 'M9', 'G90']);
  expect(state(h).job).toMatchObject({ phase: 'stopped', stopping: false, message: STOP_TEXT.stopped });
  expect(state(h)).toMatchObject({ base: 'IDLE_UNHOMED', motion: null, fault: null, queue: [], expected: [], overlays: [] });
  expect(state(h).rxm).toMatchObject({ step: null, pending: false });
  expect(h.device.snapshot()).toMatchObject({ spindle: 'off', coolant: { mist: false, flood: false } });
  expect(model(h).jobFlag).toBe(0);
}

/** Presses Stop job at `place`, at most `ms` before M5 is written, and returns what was written from then on. */
async function stopAt(h: Harness, place: (h: Harness) => boolean, ms = 400): Promise<string[]> {
  slowCheck(h);
  await start(h, FILE);
  expect(await runUntil(h, () => place(h), 5000, 0.2)).toBe(true);
  const from = writes(h).length;
  const at = h.clock.now();
  expect(h.session.stopJob()).toEqual({ allowed: true });
  expect(await runUntil(h, () => writes(h).slice(from).includes('M5'), 4000, 1)).toBe(true);
  expect(h.clock.now() - at).toBeLessThan(ms);
  await h.run(1000);
  expect(jobLines(h, from)).toEqual([]);
  expectStopped(h, from);
  return writes(h).slice(from);
}

/** The check of the file takes 50 ms at Start; the simulator's clock gives it no time of its own. */
function slowCheck(h: Harness): void {
  const wait = h.clock.setTimeout.bind(h.clock);
  h.clock.setTimeout = (run, ms) => wait(run, ms === 0 && state(h).job?.phase === 'checking' ? 50 : ms);
}

describe.each([0, 1] as const)('rxm %i, spindle and coolant on', (rxm) => {
  const places = Object.entries(PLACES).filter(([name]) => rxm === 0 || !/line-mode (?:write|read-back)/.test(name));
  it.each(places)('Stop job %s turns them off', async (_name, place) => {
    const h = await turning({ ...RT, rxm });
    await stopAt(h, place);
  });

  it.each([{ feedLimit: true }, { jobFlag: true }, {}])('the same as the first line goes out, on a board with %o', async (device) => {
    const h = await turning({ feedLimit: false, jobFlag: false, ...device, rxm });
    await start(h, FILE);
    expect(await runUntil(h, () => state(h).job?.phase === 'running', 5000, 0.2)).toBe(true);
    const from = writes(h).length;
    expect(h.session.stopJob()).toEqual({ allowed: true });
    await h.run(3000);
    expectStopped(h, from);
  });
});

it('a line-mode write that takes 300 ms is let finish; the stop follows, and the line mode is put back', async () => {
  const h = await turning({ ...RT, eepromWriteMs: 300 });
  const sent = await stopAt(h, (x) => step(x) === 'write' && owed(x, 'lineMode'), 900);
  expect(sent.filter((w) => /^\{"rxm":[01]\}$/.test(w))).toEqual(['{"rxm":0}']);
});

it.each<[string, (h: Harness) => boolean, readonly string[]]>([
  ['that waits is never written after the stop', (h) => state(h).queue.some((q) => q.line === JOB_ON), []],
  ['that was written is put back', (h) => owed(h, 'jobRuntime') && !queued(h, 'jobRuntime'), [JOB_OFF]],
])('a job flag %s', async (_, place, lines) => {
  const h = await turning();
  expect((await stopAt(h, place)).filter((w) => w.includes('"job"'))).toEqual(lines);
});

it('a stop that needs % does not send the flag-off line: % cleared the flag', async () => {
  const h = await turning();
  await start(h, FILE);
  expect(await runUntil(h, () => h.device.snapshot().velocity > 0, 5000)).toBe(true);
  const from = writes(h).length;
  expect(h.session.stopJob()).toEqual({ allowed: true });
  await h.run(4000);
  expect(writes(h).slice(from)).toContain('%');
  expect(writes(h).slice(from)).not.toContain(JOB_OFF);
  expect(model(h).jobFlag).toBe(0);
});

it('the flag-off line waits while the state of the board is in doubt', async () => {
  const s = withJob(await ready(), { phase: 'stopped', jobFlag: 1 });
  const known = tx({ ...s, rtLeaves: ['job'] });
  expect(clearFlagAfterStop(known.t)).toBe(true);
  const doubt = tx({ ...s, rtLeaves: ['job'], overlays: ['STALE'] });
  expect(clearFlagAfterStop(doubt.t)).toBe(false);
  expect(doubt.t.s.queue).toEqual([]);
});

it('Stop job right after Resume', async () => {
  const h = await turning();
  await start(h, 'G21 G90\nG1 X2 F600\nT1 M6\nM3 S1000\nG1 X20\nM30');
  expect(await runUntil(h, () => state(h).job?.phase === 'toolChange', 9000)).toBe(true);
  await h.run(500);
  expect(h.session.request({ intent: 'resume', spindleRestart: true })).toEqual({ allowed: true });
  expect(await runUntil(h, () => state(h).job?.phase === 'running', 5000, 0.2)).toBe(true);
  const from = writes(h).length;
  expect(h.session.stopJob()).toEqual({ allowed: true });
  await h.run(4000);
  expect(writes(h).slice(from).filter((w) => /^M\d/.test(w))).toEqual(['M5', 'M9']);
  expect(state(h)).toMatchObject({ job: { phase: 'stopped' }, fault: null, queue: [] });
  expect(h.device.snapshot().spindle).toBe('off');
  expect(model(h).jobFlag).toBe(0);
});

it.each(['as Start is pressed', 'at the line-mode read', 'with all rt lines waiting'])('the job can be started again after a stop %s', async (name) => {
  const h = await turning();
  await stopAt(h, PLACES[name] as (h: Harness) => boolean);
  await start(h, 'G21 G90\nG1 X2 F600\nM30');
  expect(await runUntil(h, () => state(h).job?.phase === 'done', 20_000)).toBe(true);
});

describe('lines of other presses that wait as Stop job is pressed', () => {
  it('a settings write is refused, and never written', async () => {
    const h = await turning();
    expect(h.session.writeSetting('xvm', 900)).toEqual({ allowed: true });
    const from = writes(h).length;
    expect(h.session.stopJob()).toEqual({ allowed: true });
    await h.run(3000);
    expect(state(h).settingWrite).toMatchObject({ phase: 'done', outcome: 'refused' });
    expect(writes(h).slice(from).filter((w) => w.includes('xvm') || w === 'M5' || w === 'M9')).toEqual(['M5', 'M9']);
  });

  it('an override that waits is given up, and never written', async () => {
    const build = { fb: 450.06, fv: 0.97, hv: 8, layout: 10003 };
    const h = await jobHarness({ device: { build }, session: { manifest: { ...EN_APPROVED, builds: EN_APPROVED.builds.map((b) => ({ ...b, fb: 450.06 })) } } });
    await h.run(1500);
    await start(h, zigzag(200, ['M5']));
    expect(await runUntil(h, () => state(h).job?.phase === 'running')).toBe(true);
    await h.run(1200);
    expect(await runUntil(h, () => owed(h, 'request') && state(h).writing === null, 3000, 0.2)).toBe(true);
    expect(h.session.setOverride({ channel: 'spindle', percent: 80 })).toEqual({ allowed: true });
    expect(state(h).queue[0]?.line).toBe('{"rt":{"sso":0.8}}');
    expect(h.session.stopJob()).toEqual({ allowed: true });
    await h.run(4000);
    expect(writes(h).some((w) => w.includes('sso":0.8'))).toBe(false);
    expect(writes(h).filter((w) => /^(?:M5|M9)$/.test(w)).slice(-2)).toEqual(['M5', 'M9']);
    expect(state(h)).toMatchObject({ job: { phase: 'stopped' }, fault: null });
    expect(state(h).queue.some((q) => q.purpose === 'jobRuntime')).toBe(false);
  });

  it('a bootloader entry is refused, and never written', async () => {
    const h = await turning();
    expect(h.session.request({ intent: 'flash' })).toEqual({ allowed: true });
    const from = writes(h).length;
    expect(h.session.stopJob()).toEqual({ allowed: true });
    await h.run(3000);
    expect(state(h).notices.bootRefused).toBe('something else is in progress: a move, a job or a settings write');
    expect(writes(h).slice(from).filter((w) => w.includes('boot') || /^M\d/.test(w))).toEqual(['M5', 'M9']);
  });

  it('reads that wait go out after the stop', async () => {
    const h = await turning();
    expect(h.session.read(['sys', 'x', 'y', 'z'])).toEqual({ allowed: true });
    const from = writes(h).length;
    expect(h.session.stopJob()).toEqual({ allowed: true });
    await h.run(3000);
    const sent = writes(h).slice(from);
    expect(sent.indexOf('{"z":null}')).toBeGreaterThan(sent.indexOf('M9'));
    expect(state(h)).toMatchObject({ queue: [], fault: null });
  });
});

/** The state at `place` of a start. */
async function during(place: string): Promise<SessionState> {
  const h = await turning();
  await start(h, FILE);
  expect(await runUntil(h, () => (PLACES[place] as (h: Harness) => boolean)(h), 5000, 0.2)).toBe(true);
  return state(h);
}
const CONFIG = { release: JOBS_RELEASE, manifest: EN_APPROVED, timings: DEFAULT_TIMINGS };

describe('lines of the start itself that wait as Stop job is pressed', () => {
  it('a line-mode write that waits is dropped, and the step ends', async () => {
    const s = await during('at the line-mode write');
    const waiting = { ...s, writing: null, expected: [], queue: [{ token: 'rxm', purpose: 'lineMode' as const, value: 1 }] };
    const next = reduce(CONFIG, waiting, { type: 'intent', at: 0, request: { intent: 'stopJob' } }).state;
    expect(next.rxm.step).toBeNull();
    expect(next.queue.some((q) => q.purpose === 'lineMode')).toBe(false);
  });

  it('a flag-off line that waits is dropped, and the flag counts as still on', async () => {
    const s = await during('after the job flag');
    const waiting = { ...s, job: { ...(s.job as JobState), jobFlag: 0 as const }, queue: [{ token: 'rt', purpose: 'jobRuntime' as const, line: JOB_OFF }] };
    const next = reduce(CONFIG, waiting, { type: 'intent', at: 0, request: { intent: 'stopJob' } }).state;
    expect(next.queue.some((q) => q.purpose === 'jobRuntime')).toBe(false);
    expect(next.job?.jobFlag).toBe(1);
  });

  it.each([
    ['lineMode', 'at the line-mode write', { token: 'rxm', purpose: 'lineMode' as const, value: 1 }],
    ['jobRuntime', 'at the job flag', { token: 'rt', purpose: 'jobRuntime' as const, line: JOB_ON }],
  ])('a %s line held back by the write gate ends as if it had never been queued', async (_purpose, place, line) => {
    const s = await during(place);
    const stopped = reduce(CONFIG, { ...s, expected: [], writing: { ...line, seq: 9 } }, { type: 'intent', at: 0, request: { intent: 'stopJob' } }).state;
    const next = reduce(CONFIG, stopped, { type: 'lineDropped', epoch: s.epoch, seq: 9, at: 1 }).state;
    expect(next.rxm.step).toBeNull();
    expect(next.job?.jobFlag ?? 0).toBe(0);
  });

  it('a write of the report setup belongs to the connection, not to a press: it waits behind the lines of the stop', async () => {
    const s = await during('after the job flag');
    const line = '{"si":250}';
    const setup = { ...s.reports, phase: 'configuring' as const, step: { kind: 'si' as const, token: 'si', line } as never };
    const report = { token: 'si', purpose: 'report' as const };
    const next = reduce(CONFIG, { ...s, writing: null, expected: [], reports: setup, queue: [report] }, { type: 'intent', at: 0, request: { intent: 'stopJob' } }).state;
    expect(next.writing).toMatchObject({ purpose: 'modes' });
    expect(next.queue.map((q) => q.purpose)).toEqual([...next.queue.slice(0, -1).map(() => expect.stringMatching(/^(?:modes|poll)$/)), 'report']);
    expect(next.queue.length).toBeGreaterThan(3);
  });
});

/**
 * Where the job stopped at a tool change is read at rest, never taken from a pushed report (H74). A report can be up
 * to one report interval old: bench-test, 2026-12-31, Z 0.573 kept for a machine at rest at 1. The card then said
 * "Moved" with nobody jogging, and Resume moved the machine to a point where it never stopped.
 */
import { classifyLine } from '@synthetos/protocol';
import { describe, expect, it } from 'vitest';
import { reduce, type JobState, type SessionState } from '../src/index.ts';
import { onJobMotionAnswer, onJobPoll } from '../src/session/job.ts';
import { jobView } from '../src/session/jobSnapshot.ts';
import { movedFromStop, takeStopPosition } from '../src/session/stopPosition.ts';
import { DEFAULT_TIMINGS } from '../src/session/types.ts';
import { EN_APPROVED, JOBS_RELEASE, jobHarness, runUntil, start, writes } from './jobHarness.ts';
import { ready, tx } from './jobLayerHarness.ts';
import type { Harness } from './sessionHarness.ts';

const CONFIG = { release: JOBS_RELEASE, manifest: EN_APPROVED, timings: DEFAULT_TIMINGS };
const FILE = ['G21 G90', 'G1 X5 F600', 'G1 Z10 F600', 'T2 M6', 'G1 X0', 'M30'].join('\n');
const MPO = '{"mpo":null}';
const phase = (h: Harness) => h.session.snapshot.job?.phase;
const z = (h: Harness) => h.session.snapshot.live.mpo.z as number;
const g53 = (lines: readonly string[]) => lines.filter((w) => w.startsWith('G53'));

/** The job reaches its tool change, and the board sends no report after one from the middle of the Z move. */
async function staleAtChange(): Promise<{ h: Harness; from: number }> {
  const h = await jobHarness({ rxm: 1 });
  const from = await start(h, FILE);
  expect(await runUntil(h, () => z(h) > 2 && z(h) < 8, 20_000)).toBe(true);
  h.device.setReportSuppression(true);
  expect(await runUntil(h, () => phase(h) === 'toolChange', 20_000)).toBe(true);
  return { h, from };
}

async function resumed(h: Harness): Promise<string[]> {
  const from = writes(h).length;
  expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
  expect(await runUntil(h, () => phase(h) === 'done', 60_000)).toBe(true);
  return writes(h).slice(from);
}

describe('where the job stopped', () => {
  it('is the position at rest: nobody jogged, so the card says so and Resume makes no move of its own', async () => {
    const { h, from } = await staleAtChange();
    expect(h.session.state.job?.toolChange?.at).toMatchObject({ x: 5, y: 0, z: 10 });
    expect(h.session.snapshot.job?.toolChange?.moved).toBe(false);
    const lines = writes(h).slice(from);
    expect(lines.slice(lines.indexOf('M5')).slice(0, 3)).toEqual(['M5', 'M9', MPO]);
    expect(g53(await resumed(h))).toEqual([]);
  });

  // The bench's sweep (tc-phase.nc): each move ends about 25 ms later in the 250 ms between two reports. A stale
  // position was kept in 7 of the 10 changes.
  it.each([0, 25, 50, 75, 100, 125, 150, 175, 200, 225])('a move that ends %i ms later: no G53 line when nobody moved the machine', async (ms) => {
    const h = await jobHarness({ rxm: 1 });
    const from = await start(h, ['G21 G90 G17', `G1 X2 F${(120 / (1 + ms / 1000)).toFixed(3)}`, 'T1 M6', 'G0 X0', 'M30'].join('\n'));
    expect(await runUntil(h, () => phase(h) === 'toolChange', 5000)).toBe(true);
    await h.run(300); // the report at rest is in: a stale position would now read as moved
    expect(h.session.snapshot.job?.toolChange?.moved).toBe(false);
    expect(h.session.state.job?.toolChange?.at?.x).toBe(2);
    expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'done', 5000)).toBe(true);
    expect(g53(writes(h).slice(from))).toEqual([]);
  });

  it('after a real jog Resume goes back to that point, from where the jog ended', async () => {
    const { h } = await staleAtChange();
    expect(h.session.request({ intent: 'jog', axes: { x: 1, z: 1 }, distanceMm: 3, feed: 600 })).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.state.motion === null, 10_000)).toBe(true);
    expect(await runUntil(h, () => h.session.snapshot.job?.toolChange?.moved === true, 1000)).toBe(true);
    expect(g53(await resumed(h))).toEqual(['G53 G0 Z13', 'G53 G0 X5 Y0']);
  });

  it('Resume waits for the position after a jog that no report showed', async () => {
    const { h } = await staleAtChange();
    expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 })).toEqual({ allowed: true });
    for (let i = 0; i < 10_000 && h.session.state.motion !== null; i++) await h.run(1);
    // The jog has just ended, and the last report is older than it.
    expect(h.session.snapshot.job?.toolChange?.moved).toBeNull();
    expect(h.session.request({ intent: 'resume' })).toMatchObject({ allowed: false, reason: 'The controller is still answering.' });
    await h.run(200);
    expect(g53(await resumed(h))).toEqual(['G53 G0 Z10', 'G53 G0 X5 Y0']);
  });
});

// The board never got the read. The answer to the next one must not be taken for the answer to it, again and again.
describe('a position read that is lost', () => {
  function loseReads(h: Harness, times: number): void {
    let left = times;
    const send = h.endpoint.hostWrite.bind(h.endpoint);
    h.endpoint.hostWrite = (bytes) => { if (new TextDecoder().decode(bytes).trim() !== MPO || left-- <= 0) send(bytes); };
  }

  it.each([1, 2])('at the stop, %i times: the card comes', async (times) => {
    const h = await jobHarness({ rxm: 1 });
    await start(h, FILE);
    expect(await runUntil(h, () => phase(h) === 'outputsOff', 20_000)).toBe(true);
    loseReads(h, times);
    expect(await runUntil(h, () => phase(h) === 'toolChange', 8000)).toBe(true);
    expect(h.session.state.job?.toolChange?.at).toMatchObject({ x: 5, y: 0, z: 10 });
  });

  it('after a jog: Resume is offered', async () => {
    const { h } = await staleAtChange();
    loseReads(h, 1);
    expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 })).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.snapshot.job?.toolChange?.moved === true && h.session.state.live.awaitingAxes === undefined, 8000)).toBe(true);
    await h.run(100);
    expect(g53(await resumed(h))).toEqual(['G53 G0 Z10', 'G53 G0 X5 Y0']);
  });
});

const TOOL = { index: 3, tool: 2, spindle: 'off', speed: null, mist: false, flood: false, restartsSpindle: true, at: null, units: 1, dist: 0, stoppedAt: 1 } as const;

/** M5 and M9 are answered: the read of the position is owed. */
async function reading(): Promise<SessionState> {
  const s = await ready(FILE);
  const r = tx({ ...s, base: 'PROGRAM_PAUSED', queue: [], expected: [], live: { ...s.live, mpo: { x: 5, y: 0, z: 4 } }, job: { ...(s.job as JobState), phase: 'outputsOff', toolChange: TOOL } });
  expect(onJobMotionAnswer(r.t, 'M9', 0, 10)).toBe(true);
  const [read, ...rest] = r.t.s.queue;
  expect(read).toMatchObject({ token: 'mpo' });
  expect(rest).toEqual([]);
  return { ...r.t.s, queue: [], expected: [{ ...read!, late: false }], timers: { ...r.t.s.timers, answer: 7, job: 8 } };
}

const answer = (s: SessionState, r: object, status = 0): SessionState =>
  reduce(CONFIG, s, { type: 'inbound', epoch: s.epoch, at: 20, event: classifyLine(JSON.stringify({ r, f: [s.footerRev, status, 10] })) }).state;
const again = (s: SessionState): SessionState => {
  const seq = s.timers.job;
  expect(seq).toBeDefined();
  return reduce(CONFIG, s, { type: 'timer', id: 'job', seq: seq as number, at: 200 }).state;
};
const owed = (s: SessionState) => [...s.queue, ...(s.writing === null ? [] : [s.writing]), ...s.expected.filter((e) => !e.late)].filter((q) => q.token === 'mpo').length;

/** No card, no word on whether the machine moved, no Resume. */
function waits(s: SessionState): void {
  expect(s.job).toMatchObject({ phase: 'outputsOff', toolChange: { at: null } });
  expect(jobView(s, s.job as JobState).toolChange?.moved).toBeNull();
  const resume = reduce(CONFIG, s, { type: 'intent', at: 30, request: { intent: 'resume' } });
  expect(resume.effects.find((e) => e.kind === 'decision')).toMatchObject({ decision: { allowed: false } });
}

it('the read is asked for once, also while it is being written', async () => {
  const s = await reading();
  const { late: _late, ...read } = s.expected[0]!;
  expect(owed(again({ ...s, expected: [], writing: { ...read, seq: 1 } }))).toBe(1);
  expect(owed(again(s))).toBe(1);
});

it('a card with no position to come back to does not resume', async () => {
  const card = answer(await reading(), { mpo: { x: 5, y: 0, z: 10, a: 0 } });
  const job = { ...(card.job as JobState), toolChange: { ...TOOL, stoppedAt: 1e9 } }; // no offset was changed since
  const resume = reduce(CONFIG, { ...card, queue: [], writing: null, expected: [], job }, { type: 'intent', at: 30, request: { intent: 'resume' } });
  expect(resume.effects.find((e) => e.kind === 'decision')).toMatchObject({ decision: { allowed: false, reason: 'The machine position is not known.' } });
});

describe('until the position is known', () => {
  it('the card, its Moved line and Resume wait for a complete answer', async () => {
    const s = await reading();
    waits(s);
    const done = answer(s, { mpo: { x: 5, y: 0, z: 10, a: 0 } });
    expect(done.job).toMatchObject({ phase: 'toolChange', toolChange: { at: { x: 5, y: 0, z: 10 } } });
    expect(jobView(done, done.job as JobState).toolChange?.moved).toBe(false);
  });

  it.each([
    ['refused', {}, 100],
    ['without Z', { mpo: { x: 5, y: 0 } }, 0],
  ])('an answer that is %s is no position: it is read again', async (_, r, status) => {
    const s = answer(await reading(), r, status);
    waits(s);
    expect(owed(again(s))).toBe(1);
  });

  it('a damaged answer is no position: it is read again', async () => {
    const before = await reading();
    const s = reduce(CONFIG, before, { type: 'inbound', epoch: before.epoch, at: 20, event: classifyLine('{"r":{"mpo":{"x":5,"y"') }).state;
    waits(s);
    expect(owed(again(s))).toBe(1);
  });

  it('an answer that never comes is no position: the link counts as stale, and it is read again once the board answers', async () => {
    const before = await reading();
    const s = reduce(CONFIG, before, { type: 'timer', id: 'answer', seq: 7, at: 5000 }).state;
    expect(s.overlays).toContain('STALE');
    waits(s);
    const still = again(s);
    expect(owed(still)).toBe(0);
    waits(still);
    expect(owed(again({ ...still, overlays: still.overlays.filter((o) => o !== 'STALE'), stale: null }))).toBe(1);
  });
});

it.each([undefined, null, 5, 'x', [1, 2, 3], { x: 5, y: 0 }, { x: 5, y: 0, z: 'up' }])('%j is no position', async (value) => {
  const r = tx(await reading());
  expect(takeStopPosition(r.t, value)).toBe(false);
  expect(r.t.s.job?.toolChange?.at).toBeNull();
});

it('a position that comes when no job waits for it is not kept', async () => {
  const s = await reading();
  const value = { x: 5, y: 0, z: 10 };
  expect(takeStopPosition(tx(s).t, value)).toBe(true);
  for (const job of [null, { ...(s.job as JobState), stopping: true }, { ...(s.job as JobState), phase: 'running' as const }]) {
    expect(takeStopPosition(tx({ ...s, job }).t, value)).toBe(false);
  }
});

it('an axis with no number is not shown to be there: moved', async () => {
  const s = await reading();
  const job = { ...(s.job as JobState), toolChange: { ...TOOL, at: { x: 5, y: 0, z: 4 } } };
  expect(movedFromStop({ ...s, job })).toBe(false);
  expect(movedFromStop({ ...s, job, live: { ...s.live, mpo: { x: 5, y: 0 } } })).toBe(true);
  expect(movedFromStop({ ...s, job: null })).toBeNull();
});

describe('the end of a jog at the tool change', () => {
  const REPORT = JSON.stringify({ sr: { stat: 3 } });
  const inbound = (s: SessionState, line: string): SessionState => reduce(CONFIG, s, { type: 'inbound', epoch: s.epoch, at: 40, event: classifyLine(line) }).state;

  /** The jog has ended and its end is asked for. */
  async function asked(): Promise<SessionState> {
    const card = answer(await reading(), { mpo: { x: 5, y: 0, z: 10, a: 0 } });
    const s = inbound({ ...card, live: { ...card.live, awaitingAxes: 'read' } }, REPORT);
    expect(owed(s)).toBe(1);
    return { ...s, queue: [], writing: null, expected: [{ token: 'mpo', purpose: 'request', late: false }], timers: { ...s.timers, answer: 9 } } as unknown as SessionState;
  }

  it.each([
    ['refused', (s: SessionState) => answer(s, {}, 100)],
    ['damaged', (s: SessionState) => inbound(s, '{"r":{"mpo":{"x":5,"y"')],
    ['lost', (s: SessionState) => reduce(CONFIG, s, { type: 'timer', id: 'answer', seq: 9, at: 5000 }).state],
  ])('is read again when its answer is %s, and then Resume is offered', async (_, fail) => {
    const failed = fail(await asked());
    expect(jobView(failed, failed.job as JobState).toolChange?.moved).toBeNull();
    expect(owed(failed)).toBe(0); // not at once: once per poll
    const heard = failed.overlays.includes('STALE') ? { ...again(failed), overlays: [], stale: null } : failed;
    const s = again(heard);
    expect(owed(s)).toBe(1);
    const read = { ...s, queue: [], writing: null, expected: [{ token: 'mpo', purpose: 'request', late: false }] } as unknown as SessionState;
    const known = answer(read, { mpo: { x: 6, y: 0, z: 10, a: 0 } });
    expect(jobView(known, known.job as JobState).toolChange?.moved).toBe(true);
    expect(known.live.awaitingAxes).toBeUndefined();
  });
});

it('the drain keeps no position: only the read does', async () => {
  const s = await ready(FILE);
  const rest = { stat: 3, hold: 0, vel: 0, qr: 32 } as const;
  const r = tx({
    ...s,
    base: 'RUNNING',
    live: { ...s.live, ...rest, mpo: { x: 5, y: 0, z: 0.573 } },
    polled: { ...rest, failed: false },
    job: { ...(s.job as JobState), phase: 'draining', stop: { kind: 'toolChange', index: 3 }, confirmed: 1, acked: 3, next: 3 },
  });
  onJobPoll(r.t, 10_000);
  expect(r.t.s.job).toMatchObject({ phase: 'outputsOff', toolChange: { at: null } });
});

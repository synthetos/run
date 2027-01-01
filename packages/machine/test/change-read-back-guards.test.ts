/**
 * What may be read after a stop ended a change, and how an open file is checked after it. A fault or a missing answer
 * drops the change before its stop is complete, so no course on the simulated board gets there: the guards are asked
 * directly, with the state of a real course.
 */
import { describe, expect, it } from 'vitest';
import { PHASE_2_RELEASE } from '@synthetos/safety';
import { acceptReadback, beginReceipt } from '../src/session/changeReceipt.ts';
import { maybeRereadOffsets } from '../src/session/jobOffsets.ts';
import type { JobTx } from '../src/session/jobState.ts';
import { complete } from '../src/session/motion/endings.ts';
import type { MotionTx } from '../src/session/motion.ts';
import { DEFAULT_TIMINGS, type JobState, type MotionCtx, type SessionState } from '../src/session/types.ts';
import { EN_APPROVED, jobHarness, load, runUntil } from './jobHarness.ts';

function tx(s: SessionState): MotionTx & JobTx {
  const t: MotionTx & JobTx = {
    s,
    config: { release: PHASE_2_RELEASE, manifest: EN_APPROVED, timings: DEFAULT_TIMINGS },
    set(patch) {
      t.s = { ...t.s, ...patch };
    },
    emit() {},
    arm() {},
    cancel() {},
  };
  return t;
}

/** An idle board with a checked file. */
async function opened() {
  const h = await jobHarness({ rxm: 1 });
  await load(h, 'G21 G90\nG1 X5 F600\nM30');
  expect(h.session.state.job?.phase).toBe('ready');
  return h;
}

describe('a G92 ended by Pause, at the end of the stop', () => {
  async function pausing(): Promise<SessionState> {
    const h = await opened();
    h.session.request({ intent: 'tempOffset', axes: ['x'] });
    await h.run(3);
    h.session.request({ intent: 'feedhold' });
    expect(await runUntil(h, () => h.session.state.motion?.confirmed === 1, 1000, 1)).toBe(true);
    return { ...h.session.state, queue: [] };
  }
  const ended = (s: SessionState, ctx: Partial<MotionCtx> = {}): SessionState => {
    const t = tx({ ...s, motion: { ...(s.motion as MotionCtx), ...ctx } });
    complete(t, 5000);
    return t.s;
  };
  const NOT_VERIFIED = { queue: [], job: { phase: 'loading', check: undefined }, notices: { change: { kind: 'failed', unverified: true } } };

  it('is read back when every answer is in', async () => {
    const s = ended(await pausing());
    expect(s.queue.map((q) => q.token)).toEqual(['g92', 'ofs', 'pos']);
    expect(s.notices.change?.kind).toBe('pending');
  });

  it('is not read back, and not verified, while an answer is missing', async () => {
    expect(ended(await pausing(), { lostAnswer: true })).toMatchObject(NOT_VERIFIED);
  });

  it('is not read back, and not verified, under a fault', async () => {
    const s = await pausing();
    expect(ended({ ...s, overlays: ['FAULT'] })).toMatchObject(NOT_VERIFIED);
  });
});

it('the reads for a new check wait until a fault is acknowledged', async () => {
  const { session } = await opened();
  const waiting: SessionState = { ...session.state, job: { ...(session.state.job as JobState), phase: 'loading', check: undefined } };
  const queued = (s: SessionState): number => {
    const t = tx(s);
    maybeRereadOffsets(t, true);
    return t.s.queue.length;
  };
  expect(queued({ ...waiting, overlays: ['FAULT'] })).toBe(0);
  expect(queued(waiting)).toBeGreaterThan(20);
});

describe('a change that was read back has the open file checked again', () => {
  // Without the readings of its last check (a settings write drops them) an ended job has nothing to be checked with.
  it.each([
    ['ready', true, 'at once'],
    ['ready', false, 'at once'],
    ['blocked', false, 'at once'],
    ['done', true, 'at once'],
    ['done', false, 'after new reads'],
    ['stopped', false, 'after new reads'],
  ] as const)('%s, readings kept %s: %s', async (phase, kept, when) => {
    const { session } = await opened();
    const job = session.state.job as JobState;
    const t = tx({ ...session.state, job: { ...job, phase, axisReadings: kept ? job.axisReadings : undefined } });
    const receipt = beginReceipt(t, ['coor'], 'Changed.', 5000);
    expect(acceptReadback(t, { token: 'coor', purpose: 'seed', receipt }, { value: 1, status: 0, at: 5001 })).toBe(true);
    expect(t.s.job?.phase).toBe('loading');
    expect(t.s.job?.check === undefined).toBe(when === 'after new reads');
  });
});

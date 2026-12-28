import { expect, it, vi } from 'vitest';
import { ready, tx, withJob } from './jobLayerHarness.ts';
import { complete } from '../src/session/steps.ts';
import { reduceWorkspace } from '../src/session/loadCompletion.ts';
import { LoadRunner, checkFile } from '../src/session/job/loadRunner.ts';
import type { LoadFinished } from '../src/session/types.ts';
import type { LoadTicket } from '../src/session/job/loadTicket.ts';
import { onLoadJob, onJobPrepAnswer } from '../src/session/job/load.ts';

async function pending(lines = 12) {
  const initial = await ready();
  const { t } = tx(initial);
  const text = 'G21 G90\n' + 'G1 X1 F120\nG1 X0\n'.repeat(lines);
  expect(onLoadJob(t, { intent: 'loadJob', job: { name: 'test.nc', text, c22: false } }, 100)).toEqual({ allowed: true });
  t.set({ queue: [] });
  onJobPrepAnswer(t, { purpose: 'jobPrep', token: 'unit' }, null, 101);
  const ticket = t.s.job?.check;
  if (!ticket) throw new Error('no pending load');
  return { t, ticket };
}

it.each([{ intent: 'feedhold' }, { intent: 'stopJob' }, { intent: 'spindleOffNow' }] as const)('keeps $intent immediate and discards late completion', async request => {
  const { t, ticket } = await pending();
  const plan = complete(checkFile(t.s));
  const next = reduceWorkspace(t.config, t.s, { type: 'intent', request, at: 102 });
  if (request.intent !== 'spindleOffNow') expect(next.effects).toContainEqual(expect.objectContaining({ kind: 'writeRealtime', name: 'feedhold' }));
  expect(next.state.job?.phase).toBe('blocked');
  expect(next.state.job?.lines).toHaveLength(0);
  const late = reduceWorkspace(t.config, next.state, { type: 'loadFinished', at: 103, ticket, plan });
  expect(late.state).toBe(next.state);
  expect(late.effects).toEqual([]);
});

it('requires the same generation, epoch, source, phase and purpose at commit', async () => {
  const { t, ticket } = await pending();
  const plan = complete(checkFile(t.s));
  const event: LoadFinished = { type: 'loadFinished', at: 102, ticket, plan };
  for (const stale of [
    { ...t.s, epoch: t.s.epoch + 1 },
    withJob(t.s, { check: { ...ticket } }),
    withJob(t.s, { source: { ...ticket.source } }),
    withJob(t.s, { phase: 'blocked' }),
    { ...t.s, job: null },
  ]) expect(reduceWorkspace(t.config, stale, event).state).toBe(stale);
  const wrong = { ...ticket, purpose: 'start' } as unknown as LoadTicket;
  const bad = withJob(t.s, { check: wrong });
  expect(reduceWorkspace(t.config, bad, { ...event, ticket: wrong }).state).toBe(bad);
  const done = reduceWorkspace(t.config, t.s, event).state;
  expect(done.job?.lines.length).toBeGreaterThan(0);
  expect(Object.isFrozen(done.job?.lines[0])).toBe(true);
  expect(reduceWorkspace(t.config, done, event).state).toBe(done);
});

it('never exposes partial work and drops an outstanding task after reconnect', async () => {
  const { t } = await pending(6000);
  const tasks: Array<() => void> = [];
  const dispatch = vi.fn();
  const clock = { now: () => 10, setTimeout: (fn: () => void) => tasks.push(fn), clearTimeout: vi.fn() };
  const runner = new LoadRunner(clock, () => t.s, dispatch);
  runner.observe();
  tasks.shift()!();
  expect(tasks).toHaveLength(1);
  expect(t.s.job?.lines).toHaveLength(0);
  expect(t.s.job?.report).toBeNull();
  expect(dispatch).not.toHaveBeenCalled();
  t.set({ epoch: t.s.epoch + 1 });
  tasks.shift()!();
  expect(tasks).toHaveLength(0);
  expect(dispatch).not.toHaveBeenCalled();
});

it('rejects an incomplete plan on failure and publishes no lines', async () => {
  const { t, ticket } = await pending();
  const result = reduceWorkspace(t.config, t.s, { type: 'loadFinished', at: 102, ticket, plan: null });
  expect(result.state.job).toMatchObject({ phase: 'blocked', lines: [], report: null });
  expect(result.state.job?.check).toBeUndefined();
  expect(result.effects).toEqual([]);
});

it('abandons the old computation across unload and a replacement with a repeated id', async () => {
  const { t, ticket } = await pending();
  const plan = complete(checkFile(t.s));
  const old = { type: 'loadFinished', at: 106, ticket, plan } as const;
  expect(onLoadJob(t, { intent: 'loadJob', job: null }, 102)).toEqual({ allowed: true });
  expect(onLoadJob(t, { intent: 'loadJob', job: { name: 'other.nc', text: 'M2', c22: false } }, 103)).toEqual({ allowed: true });
  t.set({ queue: [] });
  onJobPrepAnswer(t, { purpose: 'jobPrep', token: 'unit' }, null, 104);
  expect(t.s.job?.check).toBeDefined();
  expect(reduceWorkspace(t.config, t.s, old)).toEqual({ state: t.s, effects: [] });
  expect(t.s.job?.lines).toEqual([]);
});

it('yields on elapsed time before the item cap and rechecks ownership before resuming', async () => {
  const { t } = await pending();
  const tasks: Array<() => void> = [];
  const dispatch = vi.fn();
  let now = 0;
  const clock = {
    now: () => now += 6,
    postTask: (fn: () => void) => tasks.push(fn),
    setTimeout: vi.fn(), clearTimeout: vi.fn(),
  };
  const runner = new LoadRunner(clock, () => t.s, dispatch);
  runner.observe();
  tasks.shift()!();
  expect(tasks).toHaveLength(1);
  expect(dispatch).not.toHaveBeenCalled();
  expect(clock.setTimeout).not.toHaveBeenCalled();
  const result = reduceWorkspace(t.config, t.s, { type: 'linkLost', epoch: t.s.epoch, at: 102 });
  t.s = result.state;
  tasks.shift()!();
  expect(tasks).toHaveLength(0);
  expect(dispatch).not.toHaveBeenCalled();
});

it('keeps numbered moves and frozen suffix times across two batches and the final partial batch', async () => {
  const plan = (await ready('G21 G90\n' + 'G1 X1 F120\nG1 X0\n'.repeat(65))).job!;
  expect(plan.phase).toBe('ready');
  expect(plan.lines).toHaveLength(131);
  expect(plan.secondsFrom).toHaveLength(132);
  let remaining = 0;
  expect(plan.secondsFrom[131]).toBe(0);
  for (let i = 130; i > 0; i--) {
    const line = plan.lines[i]!;
    expect(line.n).toBe(i + 1);
    expect(line.sourceLine).toBe(i + 1);
    expect(line.text).toBe(`N${i + 1} ${i % 2 ? 'G1 X1 F120' : 'G1 X0'}`);
    expect(Object.isFrozen(line)).toBe(true);
    expect(Object.isFrozen(line.motion)).toBe(true);
    remaining += line.motion!.seconds;
    expect(plan.secondsFrom[i]).toBe(remaining);
  }
  expect(plan.secondsFrom[0]).toBe(remaining);
});

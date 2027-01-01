import * as overrides from '../src/session/overrides/reducer.ts';
import { onStartJob } from '../src/session/job.ts';
import { CONFIRM } from './jobHarness.ts';
import { maybeRereadOffsets } from '../src/session/jobOffsets.ts';
import { acceptReadback, beginReceipt } from '../src/session/changeReceipt.ts';
import { classifyLine } from '@synthetos/protocol';
import { checkedRequest } from '../src/session/job/resumeCheck.ts';
import { expect, it, vi } from 'vitest';
import { ready, tx, withJob } from './jobLayerHarness.ts';
import { complete } from '../src/session/steps.ts';
import { reduceWorkspace } from '../src/session/loadCompletion.ts';
import { LoadRunner, checkFile } from '../src/session/job/loadRunner.ts';
import type { LoadFinished } from '../src/session/types.ts';
import type { LoadTicket } from '../src/session/job/loadTicket.ts';
import { finishModes, onLoadJob, onJobPrepAnswer } from '../src/session/job/load.ts';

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
  expect(next.state.job?.retryCheck).toBe(true);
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

it.each(['position', 'settings'])('invalidates a parked check on a %s change alone', async kind => {
  const { t } = await pending();
  if (kind === 'settings') t.set({ expected: [{ purpose: 'request', token: 'rxm', late: false }] });
  const event = classifyLine(kind === 'position' ? '{"sr":{"mpox":42}}' : '{"r":{"rxm":1},"f":[2,0,8]}');
  const { state } = reduceWorkspace(t.config, t.s, { type: 'inbound', epoch: t.s.epoch, at: 102, event });
  if (kind === 'position') expect(state.live.mpo.x).toBe(42);
  else expect(state.values['rxm']).not.toEqual(t.s.values['rxm']);
  expect(state.job?.phase).toBe('blocked');
  expect(state.job?.check).toBeUndefined();
});

it('a stale Resume receipt cannot clear a replacement check', async () => {
  const { t, ticket } = await pending();
  const old = { ...ticket, purpose: 'resume' as const, spindleRestart: false };
  const replacement = { ...old };
  const state = withJob({ ...t.s, base: 'PROGRAM_PAUSED' }, { phase: 'toolChange', check: replacement });
  const request = checkedRequest(old, { refusal: null, note: null });
  const result = reduceWorkspace(t.config, state, { type: 'intent', request, at: 105 });
  expect(result.state.job?.check).toBe(replacement);
  expect(result.effects).toEqual([]);
});

it.each(['settingsWrite', 'xtm', 'position', 'motion'])('discards a late loadFinished after %s', async cause => {
  const { t, ticket } = await pending();
  const plan = complete(checkFile(t.s));
  if (cause === 'xtm') t.set({ expected: [{ purpose: 'request', token: 'xtm', late: false }] });
  const { state } = reduceWorkspace(t.config, t.s, cause === 'settingsWrite' || cause === 'motion'
    ? { type: 'intent', at: 102, request: cause === 'settingsWrite'
      ? { intent: 'settingsWrite', key: 'xtm', value: 42 } : { intent: 'setWorkZero', axes: ['x'] } }
    : { type: 'inbound', epoch: t.s.epoch, at: 102, event: classifyLine(cause === 'position'
      ? '{"sr":{"mpox":42}}' : '{"r":{"xtm":42},"f":[2,0,8]}') });
  if (cause === 'xtm') expect(state.values['xtm']?.value).toBe(42);
  if (cause === 'motion') expect(state.motion).not.toBeNull();
  if (cause === 'position') {
    expect(state.live.mpo.x).toBe(42);
    expect(state.motion).toBeNull();
  }
  expect(state.job?.phase).toBe('blocked');
  expect(state.job?.check).toBeUndefined();
  const late = reduceWorkspace(t.config, state, { type: 'loadFinished', ticket, plan, at: 103 });
  expect(late.state).toBe(state);
  expect(late.effects).toEqual([]);
});

it('drops a queued jobModes write on Pause before the mode line leaves', async () => {
  const initial = await ready('G1 X1 F100');
  const { t } = tx(withJob({ ...initial, base: 'PREAMBLE', values: {} }, { phase: 'checking' }));
  // Hold the pump as it is when an earlier read still awaits its answer.
  t.set({ expected: [{ purpose: 'request', token: 'unit', late: false }] });
  finishModes(t, 10, ['distance']);
  expect(t.s.job?.check).toBeUndefined();
  expect(t.s.queue[0]).toMatchObject({ intent: 'jobModes', line: 'G90' });
  const next = reduceWorkspace(t.config, t.s, { type: 'intent', request: { intent: 'feedhold' }, at: 11 });
  expect(next.state.job?.phase).toBe('failed');
  expect(next.state.queue.some(q => q.intent === 'jobModes')).toBe(false);
  expect(next.effects.some(e => e.kind === 'writeLine')).toBe(false);
  expect(next.effects.some(e => e.kind === 'writeRealtime' && e.name === 'feedhold')).toBe(true);
});

it('does not let a modes answer finish an ordinary file check', async () => {
  const { t, ticket } = await pending();
  const wrong = reduceWorkspace(t.config, t.s, { type: 'modesFinished', ticket, at: 102, needs: ['distance'] });
  expect(wrong.state).toBe(t.s);
  expect(wrong.effects).toEqual([]);
  const done = reduceWorkspace(t.config, wrong.state, { type: 'loadFinished', ticket, at: 103, plan: complete(checkFile(t.s)) });
  expect(done.state.job?.check).toBeUndefined();
  expect(done.state.job?.lines.length).toBeGreaterThan(0);
  expect(done.state.job?.report?.blocked).toBe(true);
});

it('blocks a pending file on untimed settings drift and ignores the late plan', async () => {
  const { t, ticket } = await pending();
  const plan = complete(checkFile(t.s));
  const { state } = reduceWorkspace(t.config, t.s, { type: 'driftDetected', epoch: t.s.epoch });
  expect(state.job?.phase).toBe('blocked');
  expect(state.job?.events.at(-1)).toMatchObject({ kind: 'error', t: 0, text: expect.stringContaining('interrupted') });
  const late = reduceWorkspace(t.config, state, { type: 'loadFinished', at: 103, ticket, plan });
  expect(late.state).toBe(state);
  expect(late.effects).toEqual([]);
});

it('drops a slice if Pause invalidates it during the clock check', async () => {
  const { t } = await pending();
  const tasks: (() => void)[] = [];
  const dispatch = vi.fn();
  const clock = {
    now: vi.fn().mockReturnValueOnce(0).mockImplementation(() => {
      t.s = reduceWorkspace(t.config, t.s, { type: 'intent', request: { intent: 'feedhold' }, at: 102 }).state;
      return 6;
    }),
    postTask: (task: () => void) => tasks.push(task), setTimeout: vi.fn(), clearTimeout: vi.fn(),
  };
  new LoadRunner(clock, () => t.s, dispatch).observe();
  tasks.shift()!();
  expect(t.s.job?.phase).toBe('blocked');
  expect(tasks).toHaveLength(0);
  expect(dispatch).not.toHaveBeenCalled();
});

it('fails closed on a settings answer when the pending check has no dialect', async () => {
  const { t, ticket } = await pending();
  const plan = complete(checkFile(t.s));
  t.set({ dialect: null, expected: [{ purpose: 'request', token: 'xtm', late: false }] });
  const event = classifyLine('{"r":{"xtm":42},"f":[2,0,8]}');
  const { state } = reduceWorkspace(t.config, t.s, { type: 'inbound', epoch: t.s.epoch, at: 102, event });
  expect(state.values['xtm']?.value).toBe(42);
  expect(state.job?.check).toBeUndefined();
  expect(state.job?.phase).toBe('blocked');
  const late = reduceWorkspace(t.config, state, { type: 'loadFinished', at: 103, ticket, plan });
  expect(late.state).toBe(state);
  expect(late.effects).toEqual([]);
});

it.each(['feedhold', 'failed check'] as const)('an ended job keeps its receipt through a re-zero interrupted by %s and can recheck again', async cause => {
  const original = withJob(await ready(), { phase: 'stopped', offsetsReread: true, endedAt: 880, message: 'Stopped at line 3' });
  const recheck = (s: typeof original) => {
    const { t } = tx(s);
    const receipt = beginReceipt(t, ['g54'], 'Offsets read back.', 900);
    // As `ofs` has it: otherwise the full prep reads would come before the check (restOffset.ts loadCheck).
    acceptReadback(t, { receipt, token: 'g54', purpose: 'request' }, { at: 901, value: { x: 0, y: 0, z: 0 }, status: 0 });
    return { t, ticket: t.s.job!.check!, plan: complete(checkFile(t.s)) };
  };
  const { t, ticket, plan } = recheck(original);
  const jog = reduceWorkspace(t.config, t.s, { type: 'intent', at: 902, request: { intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 300 } });
  expect(jog.state.motion).toBeNull();
  expect(jog.state.job?.check).toBe(ticket);
  const { state, effects } = reduceWorkspace(t.config, jog.state, cause === 'feedhold'
    ? { type: 'intent', at: 903, request: { intent: 'feedhold' } }
    : { type: 'loadFinished', at: 902, ticket, plan: null });
  if (cause === 'feedhold') expect(effects).toContainEqual(expect.objectContaining({ kind: 'writeRealtime', name: 'feedhold' }));
  expect(state.job).toEqual({ ...original.job, events: [...original.job!.events, expect.objectContaining({
    kind: 'info', text: cause === 'feedhold' ? 'The file could not be checked: the check was interrupted.' : 'The file could not be checked: the check failed.',
  })] });
  expect(reduceWorkspace(t.config, state, { type: 'loadFinished', at: 903, ticket, plan }).state).toBe(state);
  if (cause === 'failed check') {
    const retry = recheck(state);
    expect(retry.ticket).not.toBe(ticket);
    const result = reduceWorkspace(t.config, retry.t.s, { type: 'loadFinished', at: 904, ticket: retry.ticket, plan: retry.plan });
    expect(result.state.job?.report).toBe(retry.plan.report);
    expect(result.state.job?.phase).toBe('stopped');
  }
});

it('a missing prep snapshot never borrows live axis values for an ended-job review', async () => {
  const s = await ready();
  const { axisReadings, ...job } = s.job!;
  expect(axisReadings).toBeDefined();
  const { t } = tx({ ...s, job: { ...job, phase: 'done', endedAt: 880 } });
  const receipt = beginReceipt(t, ['g54'], 'Offsets read back.', 900);
  acceptReadback(t, { receipt, token: 'g54', purpose: 'request' }, { at: 901, value: { x: 0, y: 0, z: 1 }, status: 0 });
  expect(t.s.job?.check).toBeUndefined();
  maybeRereadOffsets(t, true);
  expect(t.s.queue.map(q => q.token)).toEqual(expect.arrayContaining(['unit', 'x', 'y', 'z']));
  // The last of them waits for its answer: they are not asked for a second time.
  const { t: last } = tx({ ...t.s, queue: [], expected: [{ purpose: 'jobPrep', token: 'z', late: false }] });
  maybeRereadOffsets(last, true);
  expect(last.s.queue).toEqual([]);
  const { state } = reduceWorkspace(t.config, t.s, { type: 'intent', at: 902, request: { intent: 'feedhold' } });
  expect(state.job).toMatchObject({ phase: 'done', endedAt: 880, report: job.report });
  expect(state.queue.some(q => q.purpose === 'jobPrep')).toBe(false);
  expect(state.job?.events.at(-1)?.text).toContain('the check was interrupted');
});

it('keeps the Stop receipt without launching a travel review when saved axis settings are missing', async () => {
  const s = await ready();
  const { axisReadings, ...job } = s.job!;
  expect(axisReadings).toBeDefined();
  const mpo = { at: 901, value: { x: 1, y: 2, z: 3 }, status: 0 };
  const { t } = tx({ ...s, values: { ...s.values, mpo },
    job: { ...job, phase: 'stopped', offsetsReread: 'reviewAfterStop', endedAt: 880 } });
  maybeRereadOffsets(t, true);
  expect(t.s.job).toMatchObject({ phase: 'stopped', offsetsReread: true, endedAt: 880, report: job.report });
  expect(t.s.job?.check).toBeUndefined();
});

it('keeps the last review on stale Stop position but sends Start through fresh prep before any job line', async () => {
  const s = await ready();
  const mpo = { at: 879, value: { x: 0, y: 0, z: 0 }, status: 0 };
  const { t } = tx(withJob({ ...s, values: { ...s.values, mpo } }, {
    phase: 'stopped', offsetsReread: 'reviewAfterStop', endedAt: 880,
  }));
  maybeRereadOffsets(t, true);
  expect(t.s.job?.report).toBe(s.job?.report);
  expect(t.s.job?.check).toBeUndefined();
  expect(t.s.job?.offsetsReread).toBe(true);
  const confirm = { ...CONFIRM, travel: s.job?.report?.travel?.confirm?.text ?? null };
  expect(onStartJob(t, { intent: 'startJob', breakpoints: [], confirm }, 900).allowed).toBe(true);
  expect(t.s.queue).toContainEqual({ purpose: 'jobPrep', token: 'mpo' });
  expect(t.s.queue.every(q => q.purpose === 'jobPrep')).toBe(true);
});

it('an ended-job review without its axis snapshot cannot borrow live modes', async () => {
  const { t } = await pending();
  const { axisReadings, ...rest } = t.s.job!;
  expect(axisReadings).toBeDefined();
  const plan = complete(checkFile({ ...t.s, job: { ...rest, previousEnd: 'stopped' } }));
  expect(plan.report.blocked).toBe(true);
  expect(plan.report.blocks).toContainEqual(expect.objectContaining({ message: expect.stringContaining('axis mode (xam) of X is not known') }));
});

it('estimates at the commanded feed while keeping the conservative queue and splitting times', async () => {
  const { snapshotOf } = await import('../src/session/snapshot.ts');
  const s = await ready('G21 G90\nG1 X10 F120\nG1 X0\nM30');
  const job = s.job;
  if (!job || !job.report) throw Error('expected a prepared job');
  expect(job.secondsFrom[0]).toBeCloseTo(20);
  const estimate = snapshotOf(s).job;
  expect(estimate?.totalSeconds).toBeCloseTo(10);
  expect(estimate?.report?.seconds).toBeCloseTo(10);
  const running = snapshotOf(withJob(s, { phase: 'running', startedAt: 1, reportedLine: 1, next: job.lines.length })).job;
  expect(running?.remainingSeconds).toBeCloseTo(10);
  expect(running?.queuedSeconds).toBeCloseTo(20);
});

it.each([0, 42])('restarts the parked review with the final machine X at %i', async x => {
  const { t, ticket } = await pending();
  const plan = complete(checkFile(t.s));
  t.set({ live: { ...t.s.live, awaitingAxes: 'requested' }, expected: [{ purpose: 'request', token: 'mpo', late: false }] });
  const event = classifyLine('{"r":{"mpo":{"x":' + x + ',"y":0,"z":0}},"f":[2,0,13]}');
  const { state } = reduceWorkspace(t.config, t.s, { type: 'inbound', epoch: t.s.epoch, at: 102, event });
  expect(state.job?.phase).toBe('loading');
  expect(state.live.mpo.x).toBe(x);
  const next = state.job!.check!;
  expect(next).not.toBe(ticket);
  expect(reduceWorkspace(t.config, state, { type: 'loadFinished', at: 103, ticket, plan }).state).toBe(state);
  const fresh = complete(checkFile(state));
  const done = reduceWorkspace(t.config, state, { type: 'loadFinished', at: 104, ticket: next, plan: fresh });
  expect(done.state.job?.report).toBe(fresh.report);
});

it('a failed final position read blocks without automatically repeating a failed read', async () => {
  const { t } = await pending();
  t.set({ live: { ...t.s.live, awaitingAxes: 'requested' }, expected: [{ purpose: 'request', token: 'mpo', late: false }] });
  const event = classifyLine('{"r":{"mpo":null},"f":[2,40,13]}');
  const { state } = reduceWorkspace(t.config, t.s, { type: 'inbound', epoch: t.s.epoch, at: 102, event });
  expect(state.job).toMatchObject({ phase: 'blocked', message: 'The file could not be checked: position not verified.' });
  expect(state.job?.retryCheck).not.toBe(true);
});

it.each([
  { base: 'JOGGING' as const },
  { motion: {} as never },
  { overlays: ['UNKNOWN' as const] },
])('cancels the final position recheck outside quiet idle: %o', async guard => {
  const { t } = await pending();
  t.set({ live: { ...t.s.live, awaitingAxes: 'requested' }, expected: [{ purpose: 'request', token: 'mpo', late: false }] });
  const event = classifyLine('{"r":{"mpo":{"x":42,"y":0,"z":0}},"f":[2,0,13]}');
  // The lower reducer itself rejects a position sampled in motion. Isolate
  // the independent ticket guard by changing state after a successful read.
  const inbound = { type: 'inbound', epoch: t.s.epoch, at: 102, event } as const;
  const reply = overrides.reduceOverrides(t.config, t.s, inbound);
  expect(reply.state.live.awaitingAxes).toBeUndefined();
  const core = vi.spyOn(overrides, 'reduceOverrides').mockReturnValueOnce({ ...reply, state: { ...reply.state, ...guard } });
  const { state } = reduceWorkspace(t.config, t.s, inbound);
  core.mockRestore();
  expect(state.job).toMatchObject({ phase: 'blocked', retryCheck: true, message: 'The file could not be checked: the check was interrupted.' });
});

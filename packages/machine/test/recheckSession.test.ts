import { refreshPosition } from './refreshPosition.ts';
import { reduce } from '../src/index.ts';
import { tx, withJob } from './jobLayerHarness.ts';
import { afterEach, expect, it, vi } from 'vitest';
import * as preparation from '../src/session/job/prepare.ts';
import * as discovery from '../src/session/jobModes.ts';
import * as replay from '../src/session/job/resumeCheck.ts';
import { confirmFor, jobHarness, jobLines, load, runUntil, start, writes } from './jobHarness.ts';

const text = 'G21 G90 G17\nG1 Z5 F600\nT1 M6\n' + 'G1 X1 F600\nG1 X0\n'.repeat(3000) + 'M30';

afterEach(() => { vi.restoreAllMocks(); });

async function parked(phase: 'start' | 'resume', file = text, spindleRestart = false) {
  const h = await jobHarness({ rxm: 1 });
  const s = h.session;
  if (phase === 'start') await load(h, file);
  else {
    await start(h, file);
    expect(await runUntil(h, () => s.snapshot.job?.phase === 'toolChange', 20_000)).toBe(true);
    expect(s.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
    await h.run(3000);
    expect(s.state.motion).toBeNull();
  }
  const from = writes(h).length;
  const tasks: Array<() => void> = [];
  Object.assign(h.clock, { postTask(task: () => void) { tasks.push(task); } });
  const reply = phase === 'start' ? s.startJob([], confirmFor(h)) : s.resumeChecked({ intent: 'resume', spindleRestart });
  if (phase === 'start') {
    expect(reply).toEqual({ allowed: true });
    await h.run(1000);
    while (s.state.job?.check?.purpose === 'modes') {
      tasks.shift()!();
      await h.run(500);
    }
  } else expect(reply).toBeInstanceOf(Promise);
  expect(s.state.job?.check?.purpose).toBe(phase);
  tasks.shift()!();
  expect(tasks.length).toBe(1);
  expect(jobLines(h, from)).toEqual([]);
  return { s, tasks, h, reply, from };
}

function* broken(): Generator<void, never> {
  yield;
  throw new Error('check interrupted by exception');
}

async function beforeFailure(purpose: 'load' | 'modes' | 'start' | 'resume') {
  const h = await jobHarness({ rxm: 1 });
  const s = h.session;
  if (purpose === 'resume') {
    await start(h, text);
    expect(await runUntil(h, () => s.snapshot.job?.phase === 'toolChange', 20_000)).toBe(true);
    expect(s.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
    await h.run(3000);
  } else if (purpose !== 'load') await load(h, text);
  return h;
}

it.each(['load', 'modes', 'start', 'resume'] as const)('settles a throwing %s generator and releases the ticket', async purpose => {
  const h = await beforeFailure(purpose);
  const s = h.session;
  const tasks: Array<() => void> = [];
  Object.assign(h.clock, { postTask(task: () => void) { tasks.push(task); } });
  if (purpose === 'modes') vi.spyOn(discovery, 'startNeedsSteps').mockImplementation(broken);
  else if (purpose === 'resume') vi.spyOn(replay, 'resumeSteps').mockImplementation(broken);
  else vi.spyOn(preparation, 'prepare').mockImplementation(broken);
  const reply = purpose === 'resume' ? s.resumeChecked({ intent: 'resume' })
    : purpose === 'load' ? s.loadJob({ name: 'fault.nc', text }) : s.startJob([], confirmFor(h));
  await h.run(1000);
  if (purpose === 'start') {
    while (s.state.job?.check?.purpose === 'modes') {
      tasks.shift()!();
      await h.run(500);
    }
  }
  expect(s.state.job?.check?.purpose).toBe(purpose);
  while (tasks.length) tasks.shift()!();
  expect(s.state.job?.check).toBeUndefined();
  const failurePhase = { load: 'blocked', modes: 'failed', start: 'failed', resume: 'toolChange' };
  expect(s.state.job?.phase).toBe(failurePhase[purpose]);
  if (purpose === 'resume') expect(await reply).toMatchObject({ allowed: false, reason: expect.stringContaining('could not be checked') });
  await refreshPosition(h);
  expect(s.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 })).toEqual({ allowed: true });
});

it('carries confirmed spindle restart through changed-Z replay', async () => {
  const file = text.replace('G1 Z5', 'M3 S12000\nG1 Z5');
  const { tasks, reply, h, from } = await parked('resume', file, true);
  while (tasks.length) tasks.shift()!();
  expect(await reply).toEqual({ allowed: true });
  await h.run(500);
  expect(writes(h).slice(from).some(line => line.includes('M3 S12000'))).toBe(true);
});

it('a second Resume is refused during the check, on the way back and after it: the job goes on once', async () => {
  const file = text.replace('G1 Z5', 'M3 S12000\nG1 Z5');
  const { s, tasks, reply, h, from } = await parked('resume', file, true);
  const again = () => s.request({ intent: 'resume', spindleRestart: true });
  while (tasks.length) {
    expect(again()).toMatchObject({ allowed: false, reason: 'Run is checking the file.' });
    tasks.shift()!();
  }
  expect(await reply).toEqual({ allowed: true });
  const phases = new Set<string | undefined>();
  for (let ms = 0; ms < 1500; ms += 1) {
    phases.add(s.state.job?.phase);
    expect(again().allowed).toBe(false);
    await h.run(1);
  }
  expect([...phases]).toEqual(['resuming', 'running']);
  const sent = writes(h).slice(from);
  expect(sent.filter((line) => line.endsWith('M6'))).toHaveLength(1);
  expect(sent.filter((line) => /\bM3\b/.test(line))).toEqual(['M3 S12000']);
  const numbers = jobLines(h, from).map((line) => line.split(' ')[0]);
  expect(numbers.length).toBeGreaterThan(10);
  expect(new Set(numbers).size).toBe(numbers.length);
});

for (const phase of ['start', 'resume'] as const) {
  it.each(['feedhold', 'stopJob'] as const)(`cancels ${phase} on %s even with the next slice posted`, async intent => {
    const { s, tasks, h, reply, from } = await parked(phase);
    expect(s.request(intent === 'feedhold' ? { intent: 'feedhold' } : { intent: 'stopJob' })).toEqual({ allowed: true });
    expect(s.state.job?.check).toBeUndefined();
    tasks.shift()!();
    expect(tasks).toEqual([]);
    await h.run(1500);
    expect(jobLines(h, from)).toEqual([]);
    if (intent === 'feedhold') expect(writes(h).slice(from)).toContain('!');
    if (phase === 'start' && intent === 'feedhold') expect(s.snapshot.job?.message).toBe('The job did not start: Pause was pressed.');
    if (phase === 'resume') expect(await reply).toMatchObject({ allowed: false });
  });
}

it('defers the changed-Z decision, refuses duplicates and sends only after the last slice', async () => {
  const { h, s, tasks, reply, from } = await parked('resume');
  expect(s.resumeChecked({ intent: 'resume' })).toMatchObject({ allowed: false });
  expect(s.state.job?.phase).toBe('toolChange');
  while (tasks.length) tasks.shift()!();
  expect(await reply).toEqual({ allowed: true });
  await h.run(500);
  expect(jobLines(h, from)[0]).toContain('T1 M6');
});

it.each(['start', 'resume'] as const)('a lost link during %s cannot publish or send from the queued slice', async phase => {
  const { h, s, tasks, reply, from } = await parked(phase);
  h.endpoint.disconnect();
  await h.run(100);
  expect(s.snapshot.overlays).toContain('LOST');
  expect(s.state.job?.check).toBeUndefined();
  tasks.shift()!();
  expect(tasks).toEqual([]);
  expect(s.snapshot.job?.phase).toBe('failed');
  expect(jobLines(h, from)).toEqual([]);
  if (phase === 'resume') expect(await reply).toMatchObject({ allowed: false });
});

it('a jog during replay cancels the old return even after the jog ends', async () => {
  const { h, s, tasks, reply, from } = await parked('resume');
  await refreshPosition(h);
  expect(s.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 })).toEqual({ allowed: true });
  expect(await reply).toMatchObject({ allowed: false, reason: 'The check was interrupted.' });
  await h.run(3000);
  tasks.shift()!();
  expect(tasks).toEqual([]);
  expect(s.snapshot.job?.phase).toBe('toolChange');
  expect(jobLines(h, from)).toEqual([]);
});

it('delivers a C35 refusal to the original caller without restarting the spindle', async () => {
  const file = text.replace('G1 Z5', 'M3 S12000\nG1 Z5');
  const { s, tasks, h, reply, from } = await parked('resume', file);
  while (tasks.length) tasks.shift()!();
  expect(await reply).toMatchObject({ allowed: false, reason: expect.stringContaining('M3 S12000') });
  await h.run(500);
  expect(s.state.job?.phase).toBe('toolChange');
  expect(s.state.job?.check).toBeUndefined();
  expect(writes(h).slice(from).some(line => line.includes('M3'))).toBe(false);
  expect(jobLines(h, from)).toEqual([]);
});

it('Pause during mode discovery cannot reach the Start replay', async () => {
  const h = await jobHarness();
  await load(h, text);
  const tasks: Array<() => void> = [];
  Object.assign(h.clock, { postTask(task: () => void) { tasks.push(task); } });
  const from = writes(h).length;
  expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
  await h.run(500);
  expect(h.session.state.job?.check?.purpose).toBe('modes');
  expect(h.session.feedhold()).toEqual({ allowed: true });
  tasks.shift()!();
  expect(tasks).toEqual([]);
  await h.run(500);
  expect(h.session.state.job).toMatchObject({ phase: 'failed', message: 'The job did not start: Pause was pressed.' });
  expect(h.session.state.job?.events.at(-1)?.text).toBe('The job did not start: Pause was pressed.');
  expect(jobLines(h, from)).toEqual([]);
  expect(writes(h).slice(from)).toContain('!');
});

it('resumes after checking more than 64 line-number replacements with the new Z zero', async () => {
  const file = 'N1 G21 G90 G17\nN2 G1 Z5 F600\nN3 T1 M6\n' + 'N4 G1 X1 F600\nN5 G1 X0\n'.repeat(3000) + 'M30';
  const { s, tasks, reply, h, from } = await parked('resume', file);
  while (tasks.length) tasks.shift()!();
  expect(await reply).toEqual({ allowed: true });
  expect(s.state.job?.check).toBeUndefined();
  await h.run(500);
  expect(jobLines(h, from)[0]).toContain('T1 M6');
});

it('rejects a stale travel receipt at the public reducer without resuming the replacement', async () => {
  const { s } = await parked('resume');
  const ticket = s.state.job!.check!;
  if (ticket.purpose !== 'resume') throw new Error('missing resume check');
  const request = replay.checkedRequest({ ...ticket }, { refusal: null, note: null });
  const result = reduce(tx(s.state).t.config, s.state, { type: 'intent', request, at: 9000 });
  expect(result.state.job?.check).toBe(ticket);
  expect(result.effects).toMatchObject([{ kind: 'decision', decision: { allowed: false, reason: 'The check expired.' } }]);
});

it.each(['held', 'stopping'])('does not queue a changed-Z resume while %s', async kind => {
  const { s } = await parked('resume');
  const before = withJob(s.state, { check: undefined, stopping: kind === 'stopping' });
  const state = kind === 'held' ? { ...before, base: 'HELD' as const } : before;
  const result = reduce(tx(state).t.config, state, { type: 'intent', request: { intent: 'resume' }, at: 9000 });
  expect(result.state.job?.check).toBeUndefined();
  expect(result.effects).toMatchObject([{ kind: 'decision', decision: { allowed: false, reason: 'The job is not paused.' } }]);
});

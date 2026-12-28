import { expect, it } from 'vitest';
import { confirmFor, jobHarness, jobLines, load, runUntil, start, writes } from './jobHarness.ts';

const text = 'G21 G90 G17\nG1 Z5 F600\nT1 M6\n' + 'G1 X1 F600\nG1 X0\n'.repeat(3000) + 'M30';

async function parked(phase: 'start' | 'resume', file = text) {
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
  const reply = phase === 'start' ? s.startJob([], confirmFor(h)) : s.resumeChecked({ intent: 'resume' });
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
  expect(h.session.state.job?.phase).toBe('failed');
  expect(jobLines(h, from)).toEqual([]);
  expect(writes(h).slice(from)).toContain('!');
});

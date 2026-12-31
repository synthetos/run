/**
 * A Pause while a job is still preparing: its checks are done, no line is sent. The board is idle, so `!` alone holds
 * nothing. The job stops before its first line, and goes on from there only with Resume (SAFETY §4.4a).
 */
import { describe, expect, it } from 'vitest';
import type { TinyGModelOptions } from '@synthetos/testkit';
import { onJobPause, onLineModeAnswer } from '../src/session/job.ts';
import { confirmFor, jobHarness, jobLines, runUntil, start, writes } from './jobHarness.ts';
import { ready, tx, withJob } from './jobLayerHarness.ts';
import type { Harness } from './sessionHarness.ts';

const FILE = 'G21 G90\nG1 X2 F600\nG1 X0\nM30';
const phase = (h: Harness) => h.session.snapshot.job?.phase;
const step = (h: Harness) => h.session.state.rxm.step?.kind;
const messages = (h: Harness) => h.session.snapshot.job?.events.map((e) => e.text) ?? [];

type Moment = 'read' | 'write' | 'readback';

/** Started, the checks done, and the line mode at `moment`. Returns the index of the first write after Start. */
async function preparing(moment: Moment, device: TinyGModelOptions = {}): Promise<{ h: Harness; from: number }> {
  const h = await jobHarness({ rxm: moment === 'read' ? 1 : 0, device });
  const from = await start(h, FILE);
  expect(await runUntil(h, () => phase(h) === 'preparing' && step(h) === moment, 10_000, 1)).toBe(true);
  expect(jobLines(h, from)).toEqual([]);
  return { h, from };
}

/** Held before the first line: nothing of the job goes out, however long it waits. */
async function heldBeforeFirstLine(h: Harness, from: number): Promise<void> {
  expect(await runUntil(h, () => phase(h) === 'paused', 5000)).toBe(true);
  await h.run(20_000);
  expect(jobLines(h, from)).toEqual([]);
  expect(h.session.snapshot).toMatchObject({ base: 'HELD', job: { phase: 'paused', message: 'Paused', sent: 0 } });
  expect(h.session.snapshot.notices.motion).toMatchObject({ kind: 'paused', text: 'Paused' });
  expect(h.device.snapshot().position[0]).toBe(0);
}

describe('Pause while a job is preparing', () => {
  it.each<Moment>(['read', 'write', 'readback'])('during the line mode %s: held before the first line, and Resume runs the whole file', async (moment) => {
    const { h, from } = await preparing(moment);
    const pressed = writes(h).length;
    expect(h.session.feedhold()).toEqual({ allowed: true });
    await h.run(0);
    expect(writes(h)[pressed]).toBe('!');
    await heldBeforeFirstLine(h, from);
    expect(messages(h)).toContain('Pause: feedhold sent.');
    expect(messages(h)).not.toContain('Streaming in line mode.');
    expect(writes(h).slice(pressed).filter((w) => /^(?:M\d|\{"rxm":0)/.test(w))).toEqual([]);

    const resumed = writes(h).length;
    expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'done', 30_000)).toBe(true);
    expect(jobLines(h, resumed)).toEqual(['N1 G21 G90', 'N2 G1 X2 F600', 'N3 G1 X0', 'N4 M30']);
    expect(writes(h).slice(resumed)).not.toContain('~');
  });

  it('Resume is refused until the job is held', async () => {
    const { h, from } = await preparing('write');
    h.session.feedhold();
    expect(h.session.request({ intent: 'resume' }).allowed).toBe(false);
    await heldBeforeFirstLine(h, from);
  });

  it('pressed twice (Escape goes to the tab and to every machine): `!` twice, one hold', async () => {
    const { h, from } = await preparing('read');
    const pressed = writes(h).length;
    h.session.feedhold();
    h.session.feedhold();
    await heldBeforeFirstLine(h, from);
    expect(writes(h).slice(pressed).filter((w) => w === '!')).toHaveLength(2);
    expect(messages(h).filter((m) => m === 'Pause: feedhold sent.')).toHaveLength(1);
  });

  it('the call the phone makes: written, then held', async () => {
    const { h, from } = await preparing('read');
    const written = h.session.stopWritten('feedhold');
    await h.run(1);
    expect(await written).toBe(true);
    await heldBeforeFirstLine(h, from);
  });

  it('only the first press is the job\'s own; the next is `!` alone', async () => {
    const s = await ready();
    const r = tx({ ...withJob(s, { phase: 'preparing', pauseAt: null }), base: 'PREAMBLE' });
    expect(onJobPause(r.t, 100)).toBe(true);
    expect(r.t.s.job).toMatchObject({ phase: 'preparing', pauseAt: 100 });
    // The second press is the caller's `!` alone.
    expect(onJobPause(r.t, 200)).toBe(false);
    expect(r.t.s.job?.pauseAt).toBe(100);
  });

});

describe('an early Pause in other starts', () => {
  it('a Pause during "Run again" holds it too, and the Pause of one run does not hold the next', async () => {
    const { h } = await preparing('read');
    h.session.feedhold();
    expect(await runUntil(h, () => phase(h) === 'paused', 5000)).toBe(true);
    h.session.request({ intent: 'resume' });
    expect(await runUntil(h, () => phase(h) === 'done', 30_000)).toBe(true);
    await h.run(2000);

    let from = writes(h).length;
    expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'done', 30_000)).toBe(true);
    expect(jobLines(h, from)).toHaveLength(4);
    await h.run(2000);

    from = writes(h).length;
    expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'preparing', 10_000, 1)).toBe(true);
    h.session.feedhold();
    await heldBeforeFirstLine(h, from);
  });

  it('between the last answer of the preparation and the first line: held as well', async () => {
    const h = await jobHarness({ rxm: 1, device: { feedLimit: true, jobFlag: true } });
    const from = await start(h, FILE);
    // The feed-limit line goes out ahead of the first job line, so the job is already running with nothing sent.
    expect(await runUntil(h, () => phase(h) === 'running', 10_000, 1)).toBe(true);
    expect(jobLines(h, from)).toEqual([]);
    h.session.feedhold();
    await heldBeforeFirstLine(h, from);
    h.session.request({ intent: 'resume' });
    expect(await runUntil(h, () => phase(h) === 'done', 30_000)).toBe(true);
    expect(jobLines(h, from)).toHaveLength(4);
  });

  it('with the feed-limit line and the job flag: both go out once, and the hold waits for no longer', async () => {
    const { h, from } = await preparing('write', { feedLimit: true, jobFlag: true });
    h.session.feedhold();
    await heldBeforeFirstLine(h, from);
    h.session.request({ intent: 'resume' });
    expect(await runUntil(h, () => phase(h) === 'done', 30_000)).toBe(true);
    const sent = writes(h).slice(from);
    expect(sent.filter((w) => w === '{"rt":{"fi":2}}')).toHaveLength(1);
    expect(sent.filter((w) => w === '{"rt":{"job":1}}')).toHaveLength(1);
    expect(jobLines(h, from)).toHaveLength(4);
  });

  it('a line mode that cannot be set still ends the job; the Pause does not keep it', async () => {
    const s = await ready();
    const r = tx({ ...withJob(s, { phase: 'preparing', pauseAt: 5 }), base: 'PREAMBLE', rxm: { ...s.rxm, step: { kind: 'write', purpose: 'job', value: 1 } } });
    onLineModeAnswer(r.t, null, 10);
    expect(r.t.s.job?.phase).toBe('failed');
    expect(r.t.s.base).toBe('IDLE_UNHOMED');
  });
});

describe('Stop job and an early Pause', () => {
  it.each<Moment>(['read', 'write', 'readback'])('Stop job right after the Pause, during the line mode %s: stopped, nothing of the job sent', async (moment) => {
    const { h, from } = await preparing(moment);
    h.session.feedhold();
    expect(h.session.stopJob()).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'stopped' && h.session.snapshot.base === 'IDLE_UNHOMED', 10_000)).toBe(true);
    await h.run(5000);
    expect(jobLines(h, from)).toEqual([]);
    expect(phase(h)).toBe('stopped');
    expect(h.session.snapshot.overlays).toEqual([]);
  });

  it.each<Moment>(['read', 'write', 'readback'])('Pause right after Stop job, during the line mode %s: still stopped', async (moment) => {
    const { h, from } = await preparing(moment);
    h.session.stopJob();
    h.session.feedhold();
    expect(await runUntil(h, () => phase(h) === 'stopped', 10_000)).toBe(true);
    await h.run(5000);
    expect(jobLines(h, from)).toEqual([]);
    expect(phase(h)).toBe('stopped');
  });

  it('Stop job from the hold: spindle and coolant off, the line mode put back, and the file can run again', async () => {
    const { h, from } = await preparing('write');
    h.session.feedhold();
    await heldBeforeFirstLine(h, from);
    const at = writes(h).length;
    expect(h.session.stopJob()).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'stopped', 10_000)).toBe(true);
    await h.run(3000);
    const after = writes(h).slice(at);
    expect(after).toEqual(expect.arrayContaining(['M5', 'M9', '{"rxm":0}']));
    expect(jobLines(h, from)).toEqual([]);
    expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
    expect(await runUntil(h, () => phase(h) === 'done', 30_000)).toBe(true);
  });
});

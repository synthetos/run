/**
 * M1 with the board's optional stop (`os`) on is the same stop as M0 (SAFETY H36, §4.7 step 7). The value is read on
 * this connection at every Start: the board keeps it only until a reset. A board that holds at a stop Run did not
 * plan for is shown as that stop, never as a job that runs for ever.
 */
import { describe, expect, it } from 'vitest';
import { sanitizeLive } from '../src/session/job/model.ts';
import { jobHarness, jobLines, runUntil, start, load, confirmFor, writes } from './jobHarness.ts';
import { onJobPoll } from '../src/session/job.ts';
import { model, ready, tx, value, withJob, type Recorder } from './jobLayerHarness.ts';
import type { Harness } from './sessionHarness.ts';

const JOB = ['G21 G90', 'M3 S12000', 'G1 X5 F600', 'M1', 'G1 X0', 'G1 X3', 'G1 X0', 'M5', 'M30'].join('\n');

/** Something other than this session's reads changed the board's value (the wire says nothing about it). */
const setOs = (h: Harness, on: 0 | 1): void => void model(h).settings.setRam('os', on);
const phase = (h: Harness) => h.session.snapshot.job?.phase;
const until = (h: Harness, wanted: string) => runUntil(h, () => phase(h) === wanted);

async function begin(h: Harness): Promise<number> {
  const from = writes(h).length;
  expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
  return from;
}

describe('M1 with optional stop on', () => {
  it('is the same stop as M0: nothing after it is sent, Run says so, and Resume finishes the job', async () => {
    const h = await jobHarness();
    setOs(h, 1);
    const before = await start(h, JOB);
    expect(await until(h, 'programStop')).toBe(true);
    expect(jobLines(h, before).at(-1)).toMatch(/^N4 M1/);
    expect(h.session.snapshot).toMatchObject({ base: 'PROGRAM_PAUSED', job: { message: 'Program stop at line 4: the spindle and coolant may still be running.' } });
    expect(model(h).snapshot().hold).toBe(6);
    expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
    expect(await until(h, 'done')).toBe(true);
  });

  it('Stop job at the M1 ends the job with the outputs off', async () => {
    const h = await jobHarness();
    setOs(h, 1);
    await start(h, JOB);
    await until(h, 'programStop');
    h.session.request({ intent: 'stopJob' });
    expect(await until(h, 'stopped')).toBe(true);
    await h.run(1000);
    expect(h.session.snapshot.live.spe).toBe(0);
  });
});

describe('where the value comes from', () => {
  it('each Start reads it once, and one read costs one line', async () => {
    const h = await jobHarness();
    const from = await start(h, JOB);
    await until(h, 'done');
    expect(writes(h).slice(from).filter((w) => w === '{"os":null}')).toHaveLength(1);
  });

  it('turned on after the file was loaded: the job stops at the M1', async () => {
    const h = await jobHarness();
    await load(h, JOB);
    setOs(h, 1);
    await begin(h);
    expect(await until(h, 'programStop')).toBe(true);
  });

  it('off again after the load, as after a reset: M1 goes on, and no stop is shown', async () => {
    const h = await jobHarness();
    setOs(h, 1);
    await load(h, JOB);
    setOs(h, 0);
    const from = await begin(h);
    const seen = new Set<string | undefined>();
    expect(await runUntil(h, () => { seen.add(phase(h)); return phase(h) === 'done'; })).toBe(true);
    expect(jobLines(h, from).some((l) => /^N4 M1/.test(l))).toBe(true);
    expect([...seen]).not.toContain('programStop');
  });

  it('a refused or missing value counts as on: Run waits at the M1 itself, so no stop is missed', async () => {
    const s = await ready(JOB);
    const m1 = (os: ReturnType<typeof value> | undefined) => {
      const { os: _read, ...values } = s.values;
      return sanitizeLive({ ...s, values: os === undefined ? values : { ...values, os } }, JOB, false).lines.find((l) => l.body === 'M1')?.barrier;
    };
    expect([m1(value(1)), m1(value(0)), m1(value(null, -1)), m1(undefined)]).toEqual([true, false, true, true]);
  });
});

describe('a board that holds at a stop Run did not plan for', () => {
  /** Starts with `os` off and turns it on once the file has been checked. */
  async function surprised(text: string): Promise<Harness> {
    const h = await jobHarness();
    await start(h, text);
    expect(await until(h, 'preparing')).toBe(true);
    expect(h.session.state.job?.lines.find((l) => l.body === 'M1')?.barrier).toBe(false);
    setOs(h, 1);
    return h;
  }

  it('shows the program stop at the M1 and not a running job, and Resume finishes it', async () => {
    const h = await surprised(JOB);
    expect(await until(h, 'programStop')).toBe(true);
    expect(h.session.snapshot).toMatchObject({ base: 'PROGRAM_PAUSED', job: { message: 'Program stop at line 4: the spindle and coolant may still be running.' } });
    expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
    expect(await until(h, 'done')).toBe(true);
  });

  it('an M0 already sent when the user paused before it is still shown as a stop after Resume', async () => {
    const h = await jobHarness();
    await start(h, ['G21 G90', 'G1 X10 F600', 'M0', 'G1 X0', 'M30'].join('\n'));
    expect(await runUntil(h, () => (h.session.snapshot.job?.sent ?? 0) === 3 && h.session.snapshot.live.vel !== 0)).toBe(true);
    h.session.request({ intent: 'feedhold' });
    expect(await until(h, 'paused')).toBe(true);
    expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
    expect(await until(h, 'programStop')).toBe(true);
    expect(h.session.snapshot.job?.stop).toEqual({ kind: 'barrier', line: 3 });
    expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
    expect(await until(h, 'done')).toBe(true);
  });

  it('takes two reads in a row at rest in the stop, and names the line the board reported when no stop word follows it', async () => {
    const s = await ready('G21 G90\nG1 X5 F600\nM1\nG1 X0\nG1 X2\nM30');
    const held = { stat: 3, hold: 6, vel: 0, qr: 30, failed: false };
    const at = (reportedLine: number | null) => tx(withJob({ ...s, base: 'RUNNING' }, { phase: 'running', next: 6, acked: 6, reportedLine }));
    const poll = (r: Recorder, polled: typeof held) => { r.t.s = { ...r.t.s, polled }; onJobPoll(r.t, 10_000); return r.t.s.job; };
    const r = at(null);
    for (const between of [{ ...held, vel: 4 }, { ...held, hold: 0 }, { ...held, stat: 5 }]) {
      expect(poll(r, held)).toMatchObject({ phase: 'running', boardStop: 1 });
      expect(poll(r, between)).toMatchObject({ phase: 'running', boardStop: 0 });
    }
    poll(r, held);
    expect(poll(r, held)).toMatchObject({ phase: 'programStop', boardStop: 0, stop: { kind: 'barrier', index: 2 } });
    const past = at(5);
    poll(past, held);
    expect(poll(past, held)).toMatchObject({ phase: 'programStop', stop: { kind: 'barrier', index: 4 } });
  });

  it.each([
    ['a move between them', ['M1', 'G1 X6', 'M1'], [3, 5]],
    ['nothing that moves between them', ['M1', 'M5', 'M1'], [3, 5]],
    ['one right after the other', ['M1', 'M1'], [3, 4]],
  ] as const)('two such stops, %s: each names its own line', async (_name, stops, lines) => {
    const h = await surprised(['G21 G90', 'G1 X5 F600', ...stops, 'G1 X7', 'M30'].join('\n'));
    for (const line of lines) {
      expect(await until(h, 'programStop')).toBe(true);
      expect(h.session.snapshot.job).toMatchObject({ stop: { kind: 'barrier', line }, message: `Program stop at line ${String(line)}: the spindle and coolant may still be running.` });
      expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
      expect(phase(h)).not.toBe('programStop');
    }
    expect(await until(h, 'done')).toBe(true);
  });

  it('Stop job there clears the lines behind the M1', async () => {
    const h = await surprised(JOB);
    await until(h, 'programStop');
    h.session.request({ intent: 'stopJob' });
    expect(await until(h, 'stopped')).toBe(true);
    expect(model(h).snapshot().hold).toBe(0);
  });

  it.each([
    ['many lines behind it', ['G1 X0', ...Array.from({ length: 60 }, (_, i) => `G1 X${i % 2}`)], []],
    ['a program stop behind it', ['G1 X0', 'M0', 'G1 X2'], ['programStop']],
    ['a tool change behind it', ['G1 X0', 'T2 M6', 'G1 X2'], ['toolChange']],
  ] as const)('with %s: each stop comes once, in order', async (_name, behind, later) => {
    const h = await surprised(['G21 G90', 'G1 X5 F600', 'M1', ...behind, 'M30'].join('\n'));
    for (const stop of ['programStop', ...later]) {
      expect(await until(h, stop)).toBe(true);
      expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
      expect(phase(h)).not.toBe(stop);
    }
    expect(await until(h, 'done')).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { JOB_LIMITS } from '../src/index.ts';
import {
  onJobFault,
  onJobLinkLost,
  onJobReset
} from '../src/session/job.ts';
import { failJob, jobStopped } from '../src/session/jobState.ts';
import { jobHarness, jobLines, runUntil, start, writes, zigzag } from './jobHarness.ts';
import { model, ready, tx, withJob } from './jobLayerHarness.ts';

describe('T-S114: a reset, a lost link or an alarm during a job (H71, H72)', () => {
  it('a reset mid-job is a FAULT with W40; nothing more is written to the board', async () => {
    const h = await jobHarness();
    await start(h, zigzag(30));
    await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 5);
    model(h).resetBoard();
    await runUntil(h, () => h.session.snapshot.overlays.includes('FAULT'));
    const at = writes(h).length;
    await h.run(5000);
    const s = h.session.snapshot;
    expect(s.fault?.cause).toBe('bannerAfterReady');
    expect(s.overlays).toContain('UNKNOWN');
    expect(s.job?.phase).toBe('failed');
    expect(s.job?.message).toMatch(/^DANGER — The controller reset during the job\. Everything queued is gone/);
    expect(writes(h).slice(at).some((w) => w.startsWith('N'))).toBe(false);
  });
});

describe('T-S114: a reset, a lost link or an alarm during a job (H71, H72)', () => {
  it('a lost link ends the job (LOST)', async () => {
    const h = await jobHarness();
    await start(h, zigzag(30));
    await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 5);
    h.endpoint.disconnect();
    await h.run(100);
    expect(h.session.snapshot.overlays).toContain('LOST');
    const last = jobLines(h).at(-1)!;
    expect(last).toMatch(/^N[0-9]+/);
    expect(h.session.snapshot.job?.lastWrittenN).toBe(Number(/^N([0-9]+)/.exec(last)![1]));
    expect(h.session.snapshot.job?.phase).toBe('failed');
    expect(h.session.snapshot.job?.message).toBe('The connection was lost. The machine may keep running what it had queued.');
    expect(h.session.state.job?.events.at(-1)?.line).toBe(h.session.snapshot.job?.stoppedAt?.line);
  });
});

describe('T-S114: a reset, a lost link or an alarm during a job (H71, H72)', () => {
  it('an alarm (a limit switch) ends the job and the session is in ALARM', async () => {
    const h = await jobHarness();
    await start(h, zigzag(30));
    await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 5);
    model(h).injectLimitSwitch(1);
    await runUntil(h, () => h.session.snapshot.base === 'ALARM');
    await h.run(2000);
    // The alarm's `er` latches a FAULT; the controller has already flushed and turned its outputs off, so no
    // flush sequence is sent into the alarm.
    expect(h.session.snapshot.job?.phase).toBe('failed');
    expect(h.session.snapshot.job?.message).toBe('The job ended. X min limit hit (input 1).');
    expect(h.session.snapshot.job?.stopping).toBe(false);
    expect(h.session.ackFault()).toEqual({ allowed: true });
    await h.run(1500);
    expect(h.session.snapshot.notices.ackFaultRefused).toBeUndefined();
    expect(h.session.snapshot.base).toBe('CONNECTED_UNKNOWN');
    expect(h.session.request({ intent: 'positionVerify' }).allowed).toBe(true);
    expect(h.session.snapshot.base).toBe('ALARM');
    expect(h.session.request({ intent: 'clearAlarm' }).allowed).toBe(true);
    await h.run(1000);
    expect(h.session.snapshot.base).toBe('IDLE_UNHOMED');
    expect(h.session.snapshot.notices.limitHit).toBeUndefined();
    expect(h.session.snapshot.job?.message).toContain('X min limit hit (input 1).');
  });
});

describe('the guards of the job decisions', () => {
  it('faults, resets and a lost link end only an active job; a liveness fault waits out the grace period', async () => {
    const s = await ready();
    const idle = tx(s);
    onJobFault(idle.t, 'integrity', 'x', 0, true);
    onJobReset(idle.t, 0);
    onJobLinkLost(idle.t, 0);
    expect(idle.t.s.job?.phase).toBe('ready');
    const live = tx(withJob(s, { phase: 'running' }));
    onJobFault(live.t, 'liveness', 'no reports', 0, true);
    expect(live.t.s.job).toMatchObject({ phase: 'failed', faultStopAt: JOB_LIMITS.faultGraceMs });
    expect(live.t.s.job?.message).toBe('The job ended. no reports.');
    expect(live.t.s.job?.events.at(-1)?.line).toBeUndefined();
    const noLink = tx(withJob(s, { phase: 'running' }));
    onJobFault(noLink.t, 'integrity', 'gone', 0, false);
    expect(noLink.t.s.job?.stopping).toBe(false);
  });
});

describe('the guards of the job decisions', () => {
  it('job state helpers: a stop of an idle job, a failed job that was being stopped', async () => {
    const s = await ready();
    const idle = tx(s);
    jobStopped(idle.t, 0);
    failJob(idle.t, 0, 'x');
    expect(idle.t.s.job?.phase).toBe('ready');
    const failed = tx(withJob(s, { phase: 'failed', stopping: true, message: null, endedAt: null }));
    jobStopped(failed.t, 5);
    expect(failed.t.s.job?.message).toBe('The job ended. Stopped: queue cleared, spindle and coolant off.');
    expect(failed.t.s.job?.endedAt).toBe(5);
  });
});

it.each(['idle', 'jog'])('acknowledges a limit from %s without reconnecting', async phase => {
  const h = await jobHarness();
  if (phase === 'jog') {
    expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 5, feed: 600 }).allowed).toBe(true);
    await h.run(100);
  }
  model(h).injectLimitSwitch(2);
  await h.run(1000);
  expect(h.session.snapshot.fault?.detail).toBe('X max limit hit (input 2).');
  expect(h.session.ackFault().allowed).toBe(true);
  await h.run(1500);
  expect(h.session.snapshot.base).toBe('CONNECTED_UNKNOWN');
  expect(h.session.request({ intent: 'positionVerify' }).allowed).toBe(true);
  expect(h.session.snapshot.base).toBe('ALARM');
  expect(h.session.request({ intent: 'clearAlarm' }).allowed).toBe(true);
  await h.run(1000);
  expect(h.session.snapshot.base).toBe('IDLE_UNHOMED');
});

it.each(['limit', 'timeout'])('allows verification after an abandoned job stop (%s)', async cause => {
  const h = await jobHarness();
  await start(h, zigzag(60).replaceAll('F3000', 'F600'));
  await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 5);
  const board = model(h);
  const receive = board.receive.bind(board);
  if (cause === 'timeout') board.receive = (byte, overrun) => { if (byte !== 33) receive(byte, overrun); };
  expect(h.session.stopJob().allowed).toBe(true);
  expect(h.session.snapshot.job?.stopping).toBe(true);
  if (cause === 'limit') board.injectLimitSwitch(2);
  await h.run(3500);
  expect(h.session.snapshot.fault?.cause).toBe(cause === 'limit' ? 'exceptionReport' : 'stopNotConfirmed');
  expect(h.session.snapshot.job?.stopping).toBe(false);
  if (cause === 'timeout') board.resetBoard();
  await h.run(1500);
  expect(h.session.ackFault().allowed).toBe(true);
  await h.run(1500);
  expect(h.session.snapshot.overlays).not.toContain('FAULT');
});

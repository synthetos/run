/**
 * A job that ended early holds where it ended (first-time walk 2026-11-08, S7): `stoppedAt` is the last execution
 * report before Stop, the same line as "Stopped at line N", and the board's later reports never
 * move it. The page draws the job card's progress from it.
 */
import { describe, expect, it } from 'vitest';
import { jobHarness, runUntil, start, zigzag } from './jobHarness.ts';
import { ready, tx, withJob } from './jobLayerHarness.ts';
import { onJobStop } from '../src/session/job.ts';
import { jobStopped } from '../src/session/jobState.ts';

describe('stoppedAt (S7)', () => {
  it('ignores the answered queue and late line reports when this run has no execution report', async () => {
    const { t } = tx(withJob(await ready(), { phase: 'running', startedAt: 1, next: 4, acked: 3 }));
    expect(onJobStop(t, 2)).toBe(true);
    t.set({ live: { ...t.s.live, line: 3 } });
    jobStopped(t, 3);
    expect(t.s.job?.stoppedAt).toBeNull();
    expect(t.s.job?.message).toBe('Stopped: queue cleared, spindle and coolant off');
    expect(t.s.job?.events.at(-1)?.line).toBeUndefined();
  });

  it('freezes the executing source line before the flush even if the board later reports a queued line', async () => {
    const h = await jobHarness();
    await start(h, '(header)\n\n' + zigzag(50));
    await runUntil(h, () => (h.session.snapshot.job?.executing?.n ?? 0) >= 4);
    const before = h.session.snapshot.job!;
    expect(before.acked).toBeGreaterThan(before.executing!.n);
    expect(before.executing!.line).toBe(before.executing!.n + 2);
    const { t } = tx(h.session.state);
    expect(onJobStop(t, 100)).toBe(true);
    t.set({ live: { ...t.s.live, line: before.acked } });
    jobStopped(t, 101);
    expect(t.s.job?.stoppedAt).toEqual(before.executing);
  });

  it('Stop job records the stop line, matching W42, and it does not move afterwards', async () => {
    const h = await jobHarness({ rxm: 0 });
    await start(h, zigzag(30));
    await runUntil(h, () => (h.session.state.job?.reportedLine ?? 0) > 0);
    expect(h.session.stopJob()).toEqual({ allowed: true });
    await runUntil(h, () => h.session.snapshot.job?.phase === 'stopped' && h.session.snapshot.footerRev === 2);
    const job = h.session.snapshot.job;
    const at = job?.stoppedAt;
    expect(at).not.toBeNull();
    expect(job?.message).toBe(`Stopped at line ${String(at?.line)}: queue cleared, spindle and coolant off`);
    expect(at?.n ?? 0).toBeGreaterThan(0);
    expect(at?.n ?? 0).toBeLessThan(job?.total ?? 0);
    await runUntil(h, () => false, 1500);
    expect(h.session.snapshot.job?.stoppedAt).toEqual(at);
  });

  it('a job that runs to its end has no stop line', async () => {
    const h = await jobHarness({ rxm: 0 });
    await start(h, zigzag(3));
    await runUntil(h, () => h.session.snapshot.job?.phase === 'done', 60_000);
    expect(h.session.snapshot.job?.stoppedAt).toBeNull();
  });
});

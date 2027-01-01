import { describe, expect, it } from 'vitest';
import { EN_APPROVED, JOBS_RELEASE, confirmFor, jobHarness, jobLines, runUntil, start, zigzag } from './jobHarness.ts';
import { Driver } from './sessionDriver.ts';
import { model } from './jobLayerHarness.ts';

describe('T-S113: breakpoints and program stops (H75, H36)', () => {
  it('stops before a breakpoint line with the queue drained, and Resume goes on from it', async () => {
    const h = await jobHarness();
    const before = await start(h, zigzag(12, [], 0.5), [8]);
    await runUntil(h, () => h.session.snapshot.job?.phase === 'breakpoint');
    const s = h.session.snapshot;
    expect(s.job?.message).toBe('Stopped at breakpoint · before line 8');
    expect(s.job?.acked).toBe(s.job?.sent);
    expect(jobLines(h, before).at(-1)).toMatch(/^N7 /);
    expect(model(h).snapshot().hold).toBe(0);
    h.session.request({ intent: 'resume' });
    await runUntil(h, () => h.session.snapshot.job?.phase === 'done', 60_000);
    expect(jobLines(h, before).filter((l) => l.startsWith('N8 '))).toHaveLength(1);
  });
});

describe('T-S113: breakpoints and program stops (H75, H36)', () => {
  it('a breakpoint set on a line already queued is reported as one that cannot be honoured (W41)', async () => {
    const h = await jobHarness();
    await start(h, zigzag(30));
    await runUntil(h, () => (h.session.snapshot.job?.sent ?? 0) > 8);
    const queued = h.session.snapshot.job?.sentThrough as number;
    expect(h.session.setBreakpoints([queued])).toEqual({ allowed: true });
    expect(h.session.snapshot.job?.events.at(-1)?.text).toBe(`Line ${queued} is already queued on the controller, so a breakpoint there cannot stop the job.`);
    expect(h.session.setBreakpoints([0])).toMatchObject({ allowed: false });
  });
});

describe('T-S113: breakpoints and program stops (H75, H36)', () => {
  it('an M0 is a host barrier: nothing after it is sent until the machine has drained (H36)', async () => {
    const h = await jobHarness();
    const before = await start(h, ['G21 G90', 'G1 X5 F600', 'M0', 'G1 X0', 'M30'].join('\n'));
    await runUntil(h, () => h.session.snapshot.job?.phase === 'programStop');
    expect(jobLines(h, before).at(-1)).toMatch(/^N3 M0/);
    h.session.request({ intent: 'resume' });
    await runUntil(h, () => h.session.snapshot.job?.phase === 'done');
    expect(h.session.snapshot.job?.phase).toBe('done');
  });

  it('at an M0 the job is at the M0 line, not at the last move before it; Resume never goes back (bench 201, O-2)', async () => {
    const h = await jobHarness();
    await start(h, ['G21 G90', 'G1 X5 F600', 'M0', 'G1 X0', 'M30'].join('\n'));
    await runUntil(h, () => h.session.snapshot.job?.phase === 'programStop');
    expect(h.session.snapshot.job?.message).toContain('line 3');
    expect(h.session.snapshot.job?.executing).toEqual({ n: 3, line: 3 });
    h.session.request({ intent: 'resume' });
    const seen = new Set<number>();
    await runUntil(h, () => {
      const at = h.session.snapshot.job?.executing;
      if (at) seen.add(at.line);
      return h.session.snapshot.job?.phase === 'done';
    });
    expect(Math.min(...seen)).toBe(3);
  });

  it('Stop job at an M0 says the M0 line', async () => {
    const h = await jobHarness();
    await start(h, ['G21 G90', 'G1 X5 F600', 'M0', 'G1 X0', 'M30'].join('\n'));
    await runUntil(h, () => h.session.snapshot.job?.phase === 'programStop');
    h.session.request({ intent: 'stopJob' });
    await runUntil(h, () => h.session.snapshot.job?.phase === 'stopped');
    expect(h.session.snapshot.job?.stoppedAt).toEqual({ n: 3, line: 3 });
  });
});

describe('the line of a program stop (bench 201, O-2; review JR-3)', () => {
  const FILE = ['G21 G90', 'G1 X5 F600', 'M0', 'G1 X0', 'M30'].join('\n');

  it('a report of the move before it, while stopped there, does not take the job back', async () => {
    const h = await jobHarness();
    await start(h, FILE);
    await runUntil(h, () => h.session.snapshot.job?.phase === 'programStop');
    // The board names the last move it ran for as long as it stands at the M0.
    const d = new Driver({ manifest: EN_APPROVED, release: JOBS_RELEASE });
    d.state = h.session.state;
    d.line('{"sr":{"line":2}}');
    expect(d.state.live.line).toBe(2);
    expect(d.state.job).toMatchObject({ phase: 'programStop', reportedLine: 3 });
  });

  it('a run started again after an M0 names its lines from the first one, not from the last M0', async () => {
    const h = await jobHarness();
    await start(h, ['G21 G90', 'G1 X5 F600', 'G1 X1', 'M0', 'G1 X0', 'M30'].join('\n'));
    await runUntil(h, () => h.session.snapshot.job?.phase === 'programStop');
    h.session.request({ intent: 'stopJob' });
    await runUntil(h, () => h.session.snapshot.job?.phase === 'ready');
    expect(h.session.startJob([], confirmFor(h))).toEqual({ allowed: true });
    const seen: number[] = [];
    await runUntil(h, () => {
      const at = h.session.snapshot.job?.executing;
      if (at && seen.at(-1) !== at.line) seen.push(at.line);
      return h.session.snapshot.job?.phase === 'programStop';
    });
    expect(seen).toEqual([2, 3, 4]);
  });
});

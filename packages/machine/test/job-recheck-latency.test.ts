/** Check each task including the final commit. Exercise the actual last Start reply
 * and the new-Z Resume recheck on a smaller input than the 1M benchmark. */
import { checkTasks } from './checkTasks.ts';
import { beforeAll, expect, it } from 'vitest';
import { ready, tx, withJob, value } from './jobLayerHarness.ts';
import { onJobPrepAnswer } from '../src/session/job/load.ts';
import { onJobResume } from '../src/session/job/resume.ts';

const text = 'G21 G90 G17\n' + 'G1 X10 Y5 F800\nG1 X0 Y0\n'.repeat(50_000);
let startMs: number;
let resumeMs: number;

// The 100 ms limit applies to each slice, not the total drain time over 100,001 lines.
beforeAll(async () => {
  const s = await ready();
  const { t } = tx(withJob({ ...s, base: 'PREAMBLE' }, { phase: 'checking', source: { text, c22: false } }));
  const start = performance.now();
  onJobPrepAnswer(t, { purpose: 'jobPrep', token: 'rxm' }, null, 101);
  startMs = performance.now() - start;
  expect(t.s.job?.phase).toBe('checking');
  startMs = Math.max(startMs, checkTasks(t).drain());
  const job = t.s.job!;
  expect(job.phase).toBe('preparing');
  expect(job.lines).toHaveLength(100_001);
  const change = {
    index: 50_000, stoppedAt: 5000, units: 1, dist: 0, tool: 2, spindle: 'off' as const,
    speed: null, mist: false, flood: false, restartsSpindle: false, at: {},
  };
  const g54 = { ...value({ x: 0, y: 0, z: 1 }), at: 5100 };
  const moved = { ...s, values: { ...s.values, g54 } };
  const paused = tx({ ...moved, base: 'PROGRAM_PAUSED', live: { ...s.live, coor: 1 },
    job: { ...job, phase: 'toolChange', startValues: s.values, toolChange: change } });
  const resume = performance.now();
  const decision = onJobResume(paused.t, { intent: 'resume' }, 6000);
  resumeMs = performance.now() - resume;
  expect(decision).toEqual({ allowed: true });
  expect(paused.t.s.job?.check?.purpose).toBe('resume');
  expect(paused.fx).toEqual([]);
  resumeMs = Math.max(resumeMs, checkTasks(paused.t).drain());
  expect(paused.t.s.job?.phase).toBe('running');
  expect(paused.fx).toContainEqual({ kind: 'decision', intent: 'resume', decision: { allowed: true } });
}, 60_000);

it('Start recheck leaves room for Pause under 100 ms (1M previously measured 5019 ms)', () => {
  expect(startMs).toBeLessThan(100);
});

it('Resume after Z re-zero leaves room for Pause under 100 ms (1M previously measured 4807 ms)', () => {
  expect(resumeMs).toBeLessThan(100);
});

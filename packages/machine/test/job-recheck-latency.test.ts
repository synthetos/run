/** These are open gaps, separate from Load. Exercise the actual last Start reply
 * and the new-Z Resume recheck on a smaller input than the 1M benchmark. */
import { checkTasks } from './checkTasks.ts';
import { beforeAll, expect, it } from 'vitest';
import { ready, tx, withJob, value } from './jobLayerHarness.ts';
import { onJobPrepAnswer } from '../src/session/job/load.ts';
import { resumeTravel } from '../src/session/jobTravel.ts';
import { sanitizeLive } from '../src/session/job/model.ts';

const text = 'G21 G90 G17\n' + 'G1 X10 Y5 F800\nG1 X0 Y0\n'.repeat(50_000);
let startMs: number;
let resumeMs: number;

// Fixture failures must fail the suite even while the two latency assertions are expected to fail.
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
  let checked = false;
  const resume = performance.now();
  const result = resumeTravel(moved, { ...job, startValues: s.values, toolChange: change }, 1, state => {
    checked = true;
    return sanitizeLive(state, text, false);
  });
  resumeMs = performance.now() - resume;
  expect(checked).toBe(true);
  expect(result.refusal).toBeNull();
});

it('Start recheck leaves room for Pause under 100 ms (1M measured 5019 ms)', () => {
  expect(startMs).toBeLessThan(100);
});

it('Resume after Z re-zero leaves room for Pause under 100 ms (1M measured 4807 ms)', () => {
  expect(resumeMs).toBeLessThan(100);
});

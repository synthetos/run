/**
 * A Pause that lands as the board reaches a program stop (PM-1). The board stands at its M0, and one Resume goes past
 * it: so the job is shown at the program stop, not as paused. A Pause before it is a pause, and the M0 still comes.
 */
import { expect, it } from 'vitest';
import { jobHarness, runUntil, start } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

const FILE = ['G21 G90', 'M3 S1000', 'G1 X10 F1000', 'M0', 'G1 X20', 'M5', 'M30'].join('\n');
const phase = (h: Harness) => h.session.snapshot.job?.phase;
const reached = (h: Harness, wanted: string) => runUntil(h, () => phase(h) === wanted, 10_000);
const atStop = (h: Harness) => { const { stat, hold } = h.device.snapshot(); return stat === 3 && hold === 6; };
const x = (h: Harness) => h.device.snapshot().position[0] as number;

async function cutting(): Promise<Harness> {
  const h = await jobHarness({ rxm: 1 });
  await start(h, FILE);
  expect(await runUntil(h, () => x(h) > 8, 5000, 5)).toBe(true);
  return h;
}

async function pause(h: Harness): Promise<void> {
  expect(h.session.request({ intent: 'feedhold' })).toEqual({ allowed: true });
  expect(await runUntil(h, () => ['paused', 'programStop'].includes(phase(h) ?? ''), 5000)).toBe(true);
  await h.run(300);
}

it('at every moment around the M0 the job says where the board stands, and the M0 is passed by one Resume only', async () => {
  const seen = new Set<string>();
  for (let ms = 0; ms <= 400; ms += 10) {
    const h = await cutting();
    await h.run(ms);
    await pause(h);
    const stopped = atStop(h);
    seen.add(stopped ? 'at the M0' : 'before it');
    expect(h.session.snapshot, `${ms} ms`).toMatchObject(stopped ? { base: 'PROGRAM_PAUSED', job: { phase: 'programStop' } } : { base: 'HELD', job: { phase: 'paused' } });
    expect(h.session.request({ intent: 'resume' }), `${ms} ms`).toEqual({ allowed: true });
    if (!stopped) {
      expect(await reached(h, 'programStop'), `${ms} ms`).toBe(true);
      expect(x(h)).toBeCloseTo(10, 2);
      await h.run(300);
      expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
    }
    expect(await reached(h, 'done'), `${ms} ms`).toBe(true);
    expect(x(h)).toBeCloseTo(20, 2);
  }
  expect(seen.size).toBe(2);
}, 120_000);

it('a second Pause lands at the M0 with the lines behind it on the board already: the job is at the M0', async () => {
  const h = await cutting();
  await pause(h);
  expect(phase(h)).toBe('paused');
  expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
  expect(await runUntil(h, () => atStop(h), 5000, 1)).toBe(true);
  expect(phase(h)).not.toBe('programStop');
  await pause(h);
  expect(h.session.snapshot.job).toMatchObject({
    phase: 'programStop', stop: { kind: 'barrier', line: 4 }, message: 'Program stop at line 4: the spindle and coolant may still be running.',
  });
  expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
  expect(await reached(h, 'done')).toBe(true);
});

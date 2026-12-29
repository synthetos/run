import { probeHarness } from './probeHarness.ts';
import { expect, it } from 'vitest';
import { droView } from '../src/index.ts';
import { jobHarness, start, writes } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

// Both the chip and Planner consume machineSource, the DRO and marker age on the same thresholds.
async function current(h: Harness, duration: number) {
  for (let elapsed = 0; elapsed < duration; elapsed += 50) {
    const s = h.session.snapshot;
    const view = droView(s, h.clock.now());
    if (view.machineSource.lag !== 'fresh' || (view.marker === null ? !s.base.startsWith('IDLE_') || view.axes[0]?.machine !== null : view.marker.lag !== 'fresh')) {
      throw new Error(JSON.stringify({ elapsed, base: s.base, live: s.live, source: view.machineSource, marker: view.marker }));
    }
    await h.run(50);
  }
}

it('ten minutes idle, spindle warm-up and a mid-job dwell do not age a stationary position', async () => {
  const h = await jobHarness();
  await current(h, 600_000);
  await start(h, 'G21 G90\nM3 S1000\nG4 P5\nG1 X10 F600\nG4 P10\nG1 X0\nM30');
  await current(h, 35_000);
  expect(writes(h).join(' ')).toContain('G4 P10');
  expect(h.session.snapshot.job?.phase).toBe('done');
}, 30_000);

it.each(['jog', 'zero', 'home'] as const)('a first %s after a minute starts a new age interval', async kind => {
  const h = await probeHarness({ eeprom: { xsx: 1, xsv: 600, xtm: 50 } });
  if (kind === 'home') {
    expect(h.session.read(['x']).allowed).toBe(true);
    await h.run(300);
  }
  await current(h, 60_000);
  const result = h.session.request(kind === 'jog' ? { intent: 'jog', axes: { x: 1 }, distanceMm: 2, feed: 600 }
    : kind === 'home' ? { intent: 'home', axes: ['x'] } : { intent: 'goToZero', axes: ['x'], safeZ: 2 });
  expect(result.allowed).toBe(true);
  await current(h, 5000);
});

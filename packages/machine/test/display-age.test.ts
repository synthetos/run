import { flush } from './simTransport.ts';
import { probeHarness } from './probeHarness.ts';
import { expect, it } from 'vitest';
import { droView } from '../src/index.ts';
import { jobHarness, start, writes, zigzag } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';

// Both the chip and Planner consume machineSource, the DRO and marker age on the same thresholds.
async function current(h: Harness, duration: number, step = 50) {
  for (let elapsed = 0; elapsed < duration; elapsed += step) {
    const s = h.session.snapshot;
    const view = droView(s, h.clock.now());
    const masked = s.base.startsWith('IDLE_') && view.axes[0]?.machine === null;
    if (view.machineSource.lag !== (masked ? 'none' : 'fresh') || (masked ? view.marker !== null : view.marker?.lag !== 'fresh')) {
      throw new Error(JSON.stringify({ elapsed, base: s.base, live: s.live, source: view.machineSource, marker: view.marker }));
    }
    // Run the firmware timers together, then settle the transport before the next display sample.
    h.clock.advance(step);
    await flush();
  }
}

it('ten minutes idle, spindle warm-up and a mid-job dwell do not age a stationary position', async () => {
  const h = await jobHarness();
  await current(h, 600_000, 1_000);
  await start(h, 'G21 G90\nM3 S1000\nG4 P5\nG1 X10 F600\nG4 P10\nG1 X0\nM30');
  await current(h, 35_000);
  expect(writes(h).join(' ')).toContain('G4 P10');
  expect(h.session.snapshot.job?.phase).toBe('done');
});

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

it('stream acknowledgements cannot renew a frozen idle sample without pushes', async () => {
  const h = await jobHarness();
  h.device.setReportSuppression(true);
  await start(h, zigzag(180));
  await h.run(6000);
  const s = h.session.snapshot;
  expect(s.base).toBe('RUNNING');
  expect(s.job?.phase).toBe('running');
  // The simulator answers velocity polls even without pushes. Exercise the retained
  // zero explicitly as well, with the real run's timestamps and receipt history.
  const frozen = { ...s, live: { ...s.live, vel: 0 } };
  expect(droView(frozen, h.clock.now()).machineSource.lag).toBe('red');
  expect(droView(s, h.clock.now()).machineSource.lag).toBe('red');
});

import { flush } from './simTransport.ts';
import { probeHarness, START, TOUCH } from './probeHarness.ts';
import { expect, it } from 'vitest';
import { droView } from '../src/index.ts';
import { jobHarness, runUntil, start, writes } from './jobHarness.ts';

const step = { intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 } as const;

it.each(['X', 'XY', 'M0', 'tool change'] as const)('stays current after %s even without a mounted page or a position refresh', async scenario => {
  const h = await jobHarness();

  if (scenario === 'X') {
    expect(h.session.request(step).allowed).toBe(true);
    expect(await runUntil(h, () => h.session.snapshot.motion === null)).toBe(true);
  } else {
    const stop = scenario === 'M0' ? 'M0' : 'T2 M6';
    // Two short XY segments still reverse X, change Y and leave Z unreported.
    const xy = 'G21 G90\nG1 X0.5 Y0.25 F600\nG1 X0 Y0.5\nM30';
    await start(h, scenario === 'XY' ? xy : ['G21 G90', 'G1 X2 F600', stop, 'G1 X3', 'M30'].join('\n'));
    const phase = scenario === 'XY' ? 'done' : scenario === 'M0' ? 'programStop' : 'toolChange';
    expect(await runUntil(h, () => h.session.snapshot.job?.phase === phase)).toBe(true);
  }
  const from = writes(h).length;
  if (scenario === 'XY') {
    // Settle the final read normally. Group quiet timers between heartbeats for the rest of the minute.
    await h.run(1000);
    for (let t = 1000; t < 60_000; t += 1000) {
      h.clock.advance(1000);
      await flush();
    }
  } else await h.run(60_000);
  const s = h.session.snapshot;
  // M0 suppresses quiet heartbeats. The age still counts up while the watchdog waits.
  // Check that age follows the link and clears on the reply, not the minute-old coordinates.
  if (scenario === 'M0') {
    expect(droView(s, h.clock.now()).machineSource.lag).toBe('fresh');
    expect(droView(s, h.clock.now()).machineSource.ageMs).toBe(h.clock.now() - s.live.lastRxAt!);
    expect(await runUntil(h, () => h.session.snapshot.live.lastRxAt !== s.live.lastRxAt, 3500)).toBe(true);
  }
  expect(droView(h.session.snapshot, h.clock.now()).machineSource.lag).toBe('fresh');
  if (scenario === 'X' || scenario === 'XY') {
    expect(writes(h).slice(from).filter(line => line.includes('mpo')).length).toBeLessThanOrEqual(scenario === 'X' ? 0 : 1);
    expect(s.live.xyzAt).toBeDefined();
    expect(h.session.request(step).allowed).toBe(true);
  }
});

it('a silent Z move is recovered by a single idle position read', async () => {
  const h = await jobHarness();
  h.device.setReportSuppression(true);
  const mark = writes(h).length;
  expect(h.session.request({ ...step, axes: { z: 1 } }).allowed).toBe(true);
  await h.run(5000);
  expect(h.session.snapshot.motion).toBeNull();
  expect(writes(h).slice(mark).filter(line => line === '{"mpo":null}')).toHaveLength(1);
  expect(h.session.snapshot.live.mpo.z).toBe(1);
  expect(h.session.request({ intent: 'goToZero', axes: ['x'], safeZ: 0 }).allowed).toBe(true);
});

it.each(['step', 'clearance', 'probe'] as const)('accepts the first %s after one filtered X jog without a page', async action => {
  const h = await probeHarness();
  expect(h.session.request(step).allowed).toBe(true);
  await h.run(60_000);
  const mark = writes(h).length;
  if (action === 'probe') {
    expect(h.session.request(TOUCH).allowed).toBe(true);
    await h.run(600);
    h.model.setProbeTouch(true);
    await h.run(400);
    h.model.setProbeTouch(false);
    await h.run(400);
    expect(h.session.request(START).allowed).toBe(true);
  } else {
    expect(h.session.request(action === 'step' ? step : { intent: 'goToZero', axes: ['x'], safeZ: 0 }).allowed).toBe(true);
  }
  await h.run(1000);
  expect(writes(h).slice(mark).join('')).toContain(action === 'probe' ? 'G38.2' : action === 'step' ? 'G1 X' : 'G0 X');
});

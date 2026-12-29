import { expect, it } from 'vitest';
import { droView } from '../src/index.ts';
import { jobHarness, runUntil, start, writes, zigzag } from './jobHarness.ts';

const step = { intent: 'jog', axes: { x: 1 }, distanceMm: 1, feed: 600 } as const;

it.each(['X', 'XY', 'M0', 'tool change'] as const)('stays current after %s even without a mounted page or a position refresh', async scenario => {
  const h = await jobHarness();

  if (scenario === 'X') {
    expect(h.session.request(step).allowed).toBe(true);
    expect(await runUntil(h, () => h.session.snapshot.motion === null)).toBe(true);
  } else {
    const stop = scenario === 'M0' ? 'M0' : 'T2 M6';
    await start(h, scenario === 'XY' ? zigzag(10) : ['G21 G90', 'G1 X2 F600', stop, 'G1 X3', 'M30'].join('\n'));
    const phase = scenario === 'XY' ? 'done' : scenario === 'M0' ? 'programStop' : 'toolChange';
    expect(await runUntil(h, () => h.session.snapshot.job?.phase === phase)).toBe(true);
  }
  const from = writes(h).length;
  await h.run(60_000);
  const s = h.session.snapshot;
  // M0 suppresses quiet heartbeats. Its link can be amber between watchdog polls.
  // Check that age follows the link and clears on the reply, not the minute-old coordinates.
  if (scenario === 'M0') {
    expect(droView(s, h.clock.now()).machineSource.ageMs).toBe(h.clock.now() - s.live.lastRxAt!);
    expect(await runUntil(h, () => h.session.snapshot.live.lastRxAt !== s.live.lastRxAt, 3500)).toBe(true);
  }
  expect(droView(h.session.snapshot, h.clock.now()).machineSource.lag).toBe('fresh');
  if (scenario === 'X' || scenario === 'XY') {
    expect(writes(h).slice(from).filter(line => line.includes('mpo'))).toEqual([]);
    expect(s.live.xyzAt).toBeDefined();
    expect(h.session.request(step).allowed).toBe(true);
  }
});

it('a silent Z move cannot be recovered by heartbeats or polls', async () => {
  const h = await jobHarness();
  h.device.setReportSuppression(true);
  expect(h.session.request({ ...step, axes: { z: 1 } }).allowed).toBe(true);
  await h.run(5000);
  expect(h.session.snapshot.motion).toBeNull();
  expect(h.session.snapshot.live.xyzAt).toBeUndefined();
  expect(h.session.request({ intent: 'goToZero', axes: ['x'], safeZ: 0 }).allowed).toBe(false);
});

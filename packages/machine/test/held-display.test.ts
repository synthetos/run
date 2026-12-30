import { flush } from './simTransport.ts';
import { expect, it } from 'vitest';
import { droView, lagOf, lagThresholds } from '../src/index.ts';
import { jobHarness, runUntil, start, writes, zigzag } from './jobHarness.ts';

it.each(['feedhold', 'M0', 'jog'] as const)('%s stays current between ENQs until the watchdog declares STALE', async kind => {
  const h = await jobHarness();
  if (kind === 'jog') {
    expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 6, feed: 600 }).allowed).toBe(true);
    await h.run(250);
  } else {
    await start(h, kind === 'M0' ? 'G21 G90\nG1 X2 F600\nM0\nG1 X3\nM30' : zigzag(30));
    if (kind === 'feedhold') expect(await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 6)).toBe(true);
  }
  if (kind !== 'M0') expect(h.session.feedhold().allowed).toBe(true);
  expect(await runUntil(h, () => h.session.snapshot.base === (kind === 'M0' ? 'PROGRAM_PAUSED' : 'HELD'))).toBe(true);
  const from = writes(h).length;
  const states = new Set<string>();
  for (let i = 0; i < 240; ++i) {
    // Sample all 60 seconds at the page’s 250 ms redraw cadence, settling each heartbeat.
    h.clock.advance(250);
    await flush();
    const s = h.session.snapshot;
    const dro = droView(s, h.clock.now());
    states.add(dro.machineSource.lag);
    states.add(dro.marker?.lag ?? 'missing');
    // The page ages both samples on its redraw tick between worker snapshots.
    states.add(lagOf((dro.machineSource.ageMs ?? 0) + 250, s.overlays.includes('STALE'), lagThresholds(s)));
  }
  expect(states).toEqual(new Set(['fresh']));
  expect(writes(h).slice(from)).not.toContain('{"mpo":null}');
  expect(writes(h).slice(from).filter(line => line === '\\x05').length).toBeGreaterThanOrEqual(18);
  h.endpoint.hostWrite = () => {};
  expect(await runUntil(h, () => h.session.snapshot.overlays.includes('STALE'), 6000)).toBe(true);
  const stale = droView(h.session.snapshot, h.clock.now());
  expect(stale.machineSource.lag).toBe('red');
  expect(stale.marker?.lag).toBe('red');
});

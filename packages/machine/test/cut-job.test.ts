/**
 * Bench 201, 2026-12-31 (P1-1, reload-midjob and linkcut-midjob): the link goes during a job. The board runs its
 * queue out and rests at stat 3 with the spindle on, as after any finished move. Only Run's own record says that
 * lines were left.
 */
import { expect, it } from 'vitest';
import { jobHarness, runUntil, start, writes, zigzag } from './jobHarness.ts';
import { PORT } from './simTransport.ts';

async function cutOff(recorded: boolean) {
  const h = await jobHarness();
  await start(h, `M3 S1000\n${zigzag(200)}`);
  expect(await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 10)).toBe(true);
  // Between two lines: a half line left on the board is another case (ORPHANED_MOTION at the first read).
  await h.run(300);
  const id =h.session.state.identity?.id ?? '';
  h.endpoint.disconnect();
  // Long enough for the queue to run out.
  await h.run(600_000);
  expect(h.session.snapshot.overlays).toContain('LOST');
  h.session.acknowledgeLost();
  h.endpoint.reconnect();
  await h.run(100);
  void h.session.connect(PORT, { interruptedJobs: new Set(recorded ? [id] : ['another board']) });
  await h.run(3000);
  expect(h.transports).toHaveLength(2);
  return { h };
}

it('is not ended by "It hasn\'t moved", and nothing is sent to the spindle', async () => {
  const { h } = await cutOff(true);
  const s = h.session.snapshot;
  expect(s.base).toBe('CONNECTED_UNKNOWN');
  expect(s.primaryOverlay).toBe('UNKNOWN');
  expect(s.live).toMatchObject({ interruptedJob: true, spe: 1 });
  expect(h.session.request({ intent: 'positionVerify' })).toMatchObject({ allowed: false, reason: 'Position not verified.' });
  expect(h.session.snapshot.overlays).toContain('UNKNOWN');
  expect(h.session.request({ intent: 'jog', feed: 600, distanceMm: 1, axes: { x: 1 } }).allowed).toBe(false);
  // writes() reads the new connection only.
  expect(writes(h).length).toBeGreaterThan(10);
  expect(writes(h).filter(line => /M5|G0|G1|G28\.|[!%~]/.test(line))).toEqual([]);
});

it('Stop job turns the spindle off and leaves the position unverified', async () => {
  const { h } = await cutOff(true);
  expect(h.session.stopJob().allowed).toBe(true);
  await h.run(4000);
  expect(h.session.snapshot.live.spe).toBe(0);
  expect(h.session.snapshot.live.interruptedJob).toBe(true);
  expect(h.session.snapshot.overlays).toContain('UNKNOWN');
});

it('ends when the position is set', async () => {
  const { h } = await cutOff(true);
  expect(h.session.request({ intent: 'setMachinePosition', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
  expect(await runUntil(h, () => !h.session.snapshot.overlays.includes('UNKNOWN'))).toBe(true);
  expect(h.session.snapshot.live.interruptedJob).toBeUndefined();
  expect(h.session.state.interruptedJobs?.size).toBe(0);
  expect(h.session.snapshot.base).toMatch(/^IDLE_/);
});

it('another board\'s record changes nothing', async () => {
  const { h } = await cutOff(false);
  expect(h.session.snapshot.live.interruptedJob).toBeUndefined();
  expect(h.session.request({ intent: 'positionVerify' }).allowed).toBe(true);
});

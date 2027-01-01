/**
 * Bench 201, 2026-12-31 (P1-1, reload-midjob and linkcut-midjob): the link goes during a job. The board runs its
 * queue out and rests at stat 3 with the spindle on, as after any finished move. Only Run's own record says that
 * lines were left.
 */
import { expect, it } from 'vitest';
import { jobHarness, runUntil, start, writes, zigzag } from './jobHarness.ts';
import type { Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

/** Three axes with switches, so that a homing can end it too. */
const SWITCHES = { __layout: 10002, xam: 1, yam: 1, zam: 1, aam: 0, xsn: 1, xsv: 1500, xtm: 150, ysn: 1, ysv: 1500, ytm: 150, zsn: 0, zsx: 1, zsv: 400, ztn: 0, ztm: 40 };

async function cutOff(recorded: boolean, eeprom?: Readonly<Record<string, number>>) {
  const h = await jobHarness(eeprom ? { device: { eeprom } } : {});
  // On for longer than the link is away below: then its running time proves that it did not restart meanwhile.
  await h.run(30_000);
  await start(h, `M3 S1000\n${zigzag(200)}`);
  expect(await runUntil(h, () => (h.session.snapshot.job?.acked ?? 0) > 10)).toBe(true);
  // Between two lines: a half line left on the board is another case (ORPHANED_MOTION at the first read).
  await h.run(300);
  const id = h.session.state.identity?.id ?? '';
  h.endpoint.disconnect();
  // Long enough for the queue to run out.
  await h.run(600_000);
  expect(h.session.snapshot.overlays).toContain('LOST');
  h.session.acknowledgeLost();
  h.endpoint.reconnect();
  await h.run(100);
  void h.session.connect(PORT, { interruptedJobs: new Map([[recorded ? id : 'another board', null]]) });
  await h.run(3000);
  expect(h.transports).toHaveLength(2);
  return { h };
}

function expectStillOpen(h: Harness): void {
  expect(h.session.snapshot.live.interruptedJob).toBe(true);
  expect(h.session.snapshot.overlays).toContain('UNKNOWN');
  expect(h.session.state.interruptedJobs?.size).toBe(1);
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
  expectStillOpen(h);
});

it('Spindle off and Pause work while the question is open, and neither answers it', async () => {
  const { h } = await cutOff(true);
  expect(h.session.request({ intent: 'feedhold' }).allowed).toBe(true);
  await h.run(1000);
  expect(writes(h)).toContain('!');
  expectStillOpen(h);
  expect(h.session.spindleOffNow().allowed).toBe(true);
  await h.run(4000);
  expect(writes(h)).toContain('M5');
  expect(h.session.snapshot.live.spe).toBe(0);
  expectStillOpen(h);
});

it('ends when the position is set, and not before the board has confirmed it', async () => {
  const { h } = await cutOff(true);
  expect(h.session.request({ intent: 'setMachinePosition', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
  expectStillOpen(h);
  expect(await runUntil(h, () => !h.session.snapshot.overlays.includes('UNKNOWN'))).toBe(true);
  expect(h.session.snapshot.live.interruptedJob).toBeUndefined();
  expect(h.session.state.interruptedJobs?.size).toBe(0);
  expect(h.session.snapshot.base).toMatch(/^IDLE_/);
});

it('is kept when the link goes before the board has confirmed the position', async () => {
  const { h } = await cutOff(true);
  expect(h.session.request({ intent: 'setMachinePosition', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
  h.endpoint.disconnect();
  await h.run(1000);
  expect(h.session.state.interruptedJobs?.size).toBe(1);
});

it('is kept by a homing that is stopped, and ends with one that succeeds', async () => {
  const { h } = await cutOff(true, SWITCHES);
  expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
  await h.run(400);
  expect(h.session.request({ intent: 'home', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
  await h.run(300);
  expect(h.session.stopJob().allowed).toBe(true);
  await h.run(5000);
  expectStillOpen(h);
  expect(h.session.request({ intent: 'home', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
  expect(await runUntil(h, () => !h.session.snapshot.overlays.includes('UNKNOWN'), 120_000)).toBe(true);
  expect(h.session.snapshot.live.interruptedJob).toBeUndefined();
  expect(h.session.state.interruptedJobs?.size).toBe(0);
});

it('another board\'s record changes nothing', async () => {
  const { h } = await cutOff(false);
  expect(h.session.snapshot.live.interruptedJob).toBeUndefined();
  expect(h.session.request({ intent: 'positionVerify' }).allowed).toBe(true);
});

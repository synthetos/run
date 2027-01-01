/**
 * "It hasn't moved" trusts the position the board counts. A board that restarted counts from 0 again, wherever the
 * machine stands, so the answer is only taken while that count is unbroken (SAFETY §3, H19, H72).
 */
import { describe, expect, it } from 'vitest';
import { runUntil } from './jobHarness.ts';
import {
  REFUSED, RESET, SWITCHES, VERIFY, acknowledged, again, at, connected, count, cutting, done, open, openButG54, pulled, restarted, setPosition, setZero,
} from './restartHarness.ts';
import type { Harness } from './sessionHarness.ts';

it('a restart during a job takes the answer away: the next cut would be 3 mm too deep', async () => {
  const { h } = await connected();
  await cutting(h);
  await restarted(h);
  expect(at(h, 2)).toBe(0);
  expect(count(h)).toMatchObject({ trusted: false, zeros: open('restart') });
  expect(h.session.request(VERIFY)).toMatchObject(REFUSED);
  expect(h.session.snapshot.overlays).toEqual(['UNKNOWN']);
  expect(h.session.request({ intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 300 }).allowed).toBe(false);
});

it('Set position ends it, and the saved zeros stay open until each axis is zeroed again', async () => {
  const { h } = await connected();
  await cutting(h);
  await restarted(h);
  await setPosition(h);
  expect(h.session.snapshot.overlays).toEqual([]);
  expect(count(h)).toMatchObject({ trusted: true, zeros: open('restart') });
  await setZero(h, ['z']);
  expect(count(h).zeros).toMatchObject(open('restart', ['x', 'y'], [1]));
  expect(count(h).zeros[1]).not.toHaveProperty('z');
  await h.session.disconnect();
  await again(h);
  expect(count(h)).toMatchObject({ trusted: true, zeros: { 1: { x: 'restart', y: 'restart' } } });
  await setZero(h, ['x', 'y']);
  expect(count(h).zeros[1]).toEqual({ a: 'restart' });
  await setZero(h, ['a']);
  expect(count(h).zeros).not.toHaveProperty('1');
});

it('a fault without a restart keeps the answer', async () => {
  const { h, mute } = await connected();
  await cutting(h);
  mute(true);
  await h.run(12_000);
  mute(false);
  await acknowledged(h);
  expect(count(h)).toMatchObject({ trusted: true, zeros: {} });
  expect(h.session.request(VERIFY)).toEqual({ allowed: true });
  expect(h.session.snapshot.base).toBe('IDLE_UNHOMED');
});

it('a restart whose start-up line was lost during a job is found after Acknowledge', async () => {
  const { h, mute } = await connected();
  await cutting(h);
  mute(true);
  h.device.receive(RESET, false);
  await h.run(12_000);
  mute(false);
  await acknowledged(h);
  expect(h.session.request(VERIFY)).toMatchObject(REFUSED);
  expect(count(h)).toMatchObject({ trusted: false, zeros: open('restart') });
});

it('a restart whose start-up line was lost while idle: the position is back at 0 without a move', async () => {
  const { h, mute } = await connected();
  await done(h, { intent: 'jog', axes: { z: 1 }, distanceMm: 5, feed: 600 }, 4000);
  mute(true);
  h.device.receive(RESET, false);
  await h.run(2500);
  mute(false);
  // The restart switched the heartbeat off: no reports. The next answer makes Run read the position again.
  expect(await runUntil(h, () => h.session.snapshot.overlays.includes('STALE'), 30_000)).toBe(true);
  expect(h.session.read(['stat'])).toMatchObject({ allowed: true });
  await h.run(1000);
  expect(h.session.snapshot.overlays).toContain('FAULT');
  expect(h.session.snapshot.fault?.detail).toMatch(/restarted/);
  await acknowledged(h);
  expect(h.session.request(VERIFY)).toMatchObject(REFUSED);
});

it('the same restart found before the silence is noticed: a read shows 0, 0, 0', async () => {
  const { h, mute } = await connected();
  await done(h, { intent: 'jog', axes: { z: 1 }, distanceMm: 5, feed: 600 }, 4000);
  mute(true);
  h.device.receive(RESET, false);
  await h.run(2000);
  mute(false);
  expect(h.session.snapshot.overlays).toEqual([]);
  expect(h.session.read(['mpo'])).toEqual({ allowed: true });
  await h.run(200);
  expect(h.session.snapshot.fault?.detail).toMatch(/restarted/);
  await acknowledged(h);
  expect(h.session.request(VERIFY)).toMatchObject(REFUSED);
});

it('a lost connection: the answer stays when the board ran on, and goes when it restarted', async () => {
  const { h } = await connected();
  await h.run(20_000);
  await pulled(h, () => h.run(60_000));
  expect(h.session.snapshot.overlays).toEqual(['UNKNOWN']);
  expect(h.session.request(VERIFY)).toEqual({ allowed: true });
  await pulled(h, async () => { await h.run(3000); h.device.receive(RESET, false); await h.run(60_000); });
  expect(h.session.request(VERIFY)).toMatchObject(REFUSED);
  expect(count(h).zeros).toEqual(open('restart'));
});

it('a page that knows nothing of the board: homed flags prove the count, otherwise there is no answer', async () => {
  const unknown = await connected({ unknown: true });
  expect(unknown.h.session.request(VERIFY)).toMatchObject(REFUSED);
  expect(count(unknown.h)).toMatchObject({ trusted: false, zeros: {} });
  const homed = await connected({ unknown: true }, { homed: ['z'] });
  expect(homed.h.session.request(VERIFY)).toEqual({ allowed: true });
});

it('an ordinary connection is trusted as before, also after a restart in between', async () => {
  const { h } = await connected();
  expect(h.session.snapshot.base).toBe('IDLE_UNHOMED');
  expect(count(h)).toEqual({ trusted: true, zeros: {}, start: null });
  await h.session.disconnect();
  h.device.receive(RESET, false);
  await h.run(3000);
  await again(h);
  expect(h.session.snapshot).toMatchObject({ base: 'IDLE_UNHOMED', overlays: [] });
  expect(count(h)).toEqual({ trusted: true, zeros: open('restart'), start: null });
});

describe('homing by switches after a restart', () => {
  it('a zero that was set before the axis was homed stays open until it is set; one set after it does not', async () => {
    const { h } = await connected({}, { eeprom: SWITCHES });
    const home = async (): Promise<void> => {
      expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
      await h.run(400);
      expect(h.session.request({ intent: 'home', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
      expect(await runUntil(h, () => h.session.snapshot.base === 'IDLE_HOMED', 120_000)).toBe(true);
    };
    await restarted(h);
    await home();
    expect(count(h)).toEqual({ trusted: true, zeros: open('restart'), start: null });
    await setZero(h);
    expect(count(h).zeros).toEqual(openButG54('restart'));
    await restarted(h);
    expect(count(h).zeros).toEqual(open('restart'));
    await home();
    expect(count(h).zeros).toEqual(openButG54('restart'));
  });
});

describe('a firmware update is a restart like any other', () => {
  async function update(h: Harness): Promise<void> {
    await h.session.disconnect();
    h.device.receive(RESET, false);
    await h.run(3000);
    await again(h, { unknown: 'update' });
  }

  it('one press of Set position ends the question, and the saved zeros stay open', async () => {
    const { h } = await connected();
    await done(h, { intent: 'jog', axes: { x: 1 }, distanceMm: 2, feed: 600 }, 4000);
    expect(at(h, 0)).toBe(2);
    await update(h);
    expect(at(h, 0)).toBe(0);
    expect(h.session.snapshot.overlays).toEqual(['UNKNOWN']);
    expect(count(h).zeros).toEqual(open('restart'));
    await setPosition(h);
    expect(h.session.snapshot.base).toBe('IDLE_UNHOMED');
    expect(count(h)).toMatchObject({ trusted: true, zeros: open('restart') });
  });

  it('also on a page that never saw the board before, and when it was cut off and done again', async () => {
    const { h } = await connected({ unknown: 'update' });
    expect(count(h).zeros).toEqual(open('restart'));
    await update(h);
    expect(count(h).zeros).toEqual(open('restart'));
  });
});

it('Set position after a doubt that no restart explains opens the saved zeros too', async () => {
  const { h } = await connected({ unknown: true });
  expect(count(h)).toMatchObject({ trusted: false, zeros: {} });
  await setPosition(h);
  expect(count(h)).toMatchObject({ trusted: true, zeros: open('doubt') });
});

it('Set position with nothing in doubt opens none', async () => {
  const { h } = await connected();
  await setPosition(h);
  expect(count(h)).toMatchObject({ trusted: true, zeros: {} });
});

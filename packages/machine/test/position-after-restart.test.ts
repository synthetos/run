/**
 * "It hasn't moved" trusts the position the board counts. A board that restarted counts from 0 again, wherever the
 * machine stands, so the answer is only taken while that count is unbroken (SAFETY §3, H19, H72).
 */
import { describe, expect, it } from 'vitest';
import { EN_APPROVED, JOBS_RELEASE, runUntil, start } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const FILE = 'G21 G90\nG0 Z5\nG0 X2 Y2\nG1 Z-3 F300\nG1 X20\nG0 Z5\nM30';
const ID = 'SIM-EN-0001';
const RESET = 0x18;
const VERIFY = { intent: 'positionVerify' } as const;
const REFUSED = { allowed: false, reason: 'Position not verified.' };

type MachineConnectOptions = NonNullable<Parameters<Harness['session']['connect']>[1]>;

interface Board { readonly h: Harness; readonly mute: (on: boolean) => void }

/** A session whose board can be made to talk into the void. */
async function connected(options: MachineConnectOptions = {}, homed: readonly ('x' | 'y' | 'z')[] = []): Promise<Board> {
  const h = harness('en', { device: { start: 'ready', rxm: 0, id: ID }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  let muted = false;
  const listen = h.endpoint.onHostData.bind(h.endpoint);
  h.endpoint.onHostData = (receive) => listen((bytes) => { if (!muted) receive(bytes); });
  if (homed.length > 0) h.device.setHomed([...homed]);
  void h.session.connect(PORT, options);
  await h.run(4000);
  return { h, mute: (on) => { muted = on; } };
}

const at = (h: Harness, axis: number) => h.device.snapshot().position[axis] as number;
const count = (h: Harness) => h.session.snapshot.positionCount;

/** The job runs until the tool is at Z-3 in the work. */
async function cutting(h: Harness): Promise<void> {
  await start(h, FILE);
  expect(await runUntil(h, () => at(h, 0) > 8 && at(h, 2) < -2.9, 20_000)).toBe(true);
}

async function acknowledged(h: Harness): Promise<void> {
  h.session.stopJob();
  await h.run(15_000);
  expect(h.session.ackFault()).toEqual({ allowed: true });
  await h.run(8000);
  expect(h.session.snapshot).toMatchObject({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'] });
}

async function again(h: Harness, options: MachineConnectOptions = {}): Promise<void> {
  void h.session.connect(PORT, options);
  await h.run(5000);
}

async function pulled(h: Harness, meanwhile: () => Promise<void>): Promise<void> {
  h.endpoint.disconnect();
  await h.run(1000);
  h.session.acknowledgeLost();
  await meanwhile();
  h.endpoint.reconnect();
  await h.run(100);
  await again(h);
}

it('a restart during a job takes the answer away: the next cut would be 3 mm too deep', async () => {
  const { h } = await connected();
  await cutting(h);
  h.device.receive(RESET, false);
  await h.run(6000);
  await acknowledged(h);
  expect(at(h, 2)).toBe(0);
  expect(count(h)).toEqual({ trusted: false, zeros: ['x', 'y', 'z'] });
  expect(h.session.request(VERIFY)).toMatchObject(REFUSED);
  expect(h.session.snapshot.overlays).toEqual(['UNKNOWN']);
  expect(h.session.request({ intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 300 }).allowed).toBe(false);
});

it('Set position ends it, and the saved zeros stay open until each axis is zeroed again', async () => {
  const { h } = await connected();
  await cutting(h);
  h.device.receive(RESET, false);
  await h.run(6000);
  await acknowledged(h);
  expect(h.session.request({ intent: 'setMachinePosition', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
  await h.run(5000);
  expect(h.session.snapshot.overlays).toEqual([]);
  expect(count(h)).toEqual({ trusted: true, zeros: ['x', 'y', 'z'] });
  expect(h.session.request({ intent: 'setWorkZero', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(4000);
  expect(count(h).zeros).toEqual(['x', 'y']);
  await h.session.disconnect();
  await again(h);
  expect(count(h)).toEqual({ trusted: true, zeros: ['x', 'y'] });
  expect(h.session.request({ intent: 'setWorkZero', axes: ['x', 'y'] })).toEqual({ allowed: true });
  await h.run(4000);
  expect(count(h).zeros).toEqual([]);
});

it('a fault without a restart keeps the answer', async () => {
  const { h, mute } = await connected();
  await cutting(h);
  mute(true);
  await h.run(12_000);
  mute(false);
  await acknowledged(h);
  expect(count(h)).toEqual({ trusted: true, zeros: [] });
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
  expect(count(h)).toEqual({ trusted: false, zeros: ['x', 'y', 'z'] });
});

it('a restart whose start-up line was lost while idle: the position is back at 0 without a move', async () => {
  const { h, mute } = await connected();
  expect(h.session.request({ intent: 'jog', axes: { z: 1 }, distanceMm: 5, feed: 600 })).toEqual({ allowed: true });
  await h.run(4000);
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

it('a lost connection: the answer stays when the board ran on, and goes when it restarted', async () => {
  const { h } = await connected();
  await h.run(20_000);
  await pulled(h, () => h.run(60_000));
  expect(h.session.snapshot.overlays).toEqual(['UNKNOWN']);
  expect(h.session.request(VERIFY)).toEqual({ allowed: true });
  await pulled(h, async () => { await h.run(3000); h.device.receive(RESET, false); await h.run(60_000); });
  expect(h.session.request(VERIFY)).toMatchObject(REFUSED);
  expect(count(h).zeros).toEqual(['x', 'y', 'z']);
});

it('a page that knows nothing of the board: homed flags prove the count, otherwise there is no answer', async () => {
  const unknown = await connected({ unknown: true });
  expect(unknown.h.session.request(VERIFY)).toMatchObject(REFUSED);
  expect(count(unknown.h)).toEqual({ trusted: false, zeros: [] });
  const homed = await connected({ unknown: true }, ['z']);
  expect(homed.h.session.request(VERIFY)).toEqual({ allowed: true });
});

it('an ordinary connection is trusted as before, also after a restart in between', async () => {
  const { h } = await connected();
  expect(h.session.snapshot.base).toBe('IDLE_UNHOMED');
  expect(count(h)).toEqual({ trusted: true, zeros: [] });
  await h.session.disconnect();
  h.device.receive(RESET, false);
  await h.run(3000);
  await again(h);
  expect(h.session.snapshot).toMatchObject({ base: 'IDLE_UNHOMED', overlays: [] });
  expect(count(h)).toEqual({ trusted: true, zeros: ['x', 'y', 'z'] });
});

describe('homing by switches after a restart', () => {
  async function withSwitches(): Promise<Harness> {
    const eeprom = { __layout: 10002, xam: 1, yam: 1, zam: 1, aam: 0, xsn: 1, xsv: 1500, xtm: 150, ysn: 1, ysv: 1500, ytm: 150, zsn: 0, zsx: 1, zsv: 400, ztn: 0, ztm: 40 };
    const h = harness('en', { device: { start: 'ready', rxm: 0, id: ID, eeprom }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
    void h.session.connect(PORT);
    await h.run(4000);
    return h;
  }
  async function home(h: Harness): Promise<void> {
    expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
    await h.run(400);
    expect(h.session.request({ intent: 'home', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.snapshot.base === 'IDLE_HOMED', 120_000)).toBe(true);
  }
  async function restarted(h: Harness): Promise<void> {
    h.device.receive(RESET, false);
    await h.run(6000);
    await acknowledged(h);
    expect(count(h)).toEqual({ trusted: false, zeros: ['x', 'y', 'z'] });
  }

  it('the machine was homed before: the saved zeros are right again', async () => {
    const h = await withSwitches();
    await home(h);
    await restarted(h);
    await home(h);
    expect(count(h)).toEqual({ trusted: true, zeros: [] });
  });

  it('it was not: the saved zeros stood on no switch, and stay open until they are set', async () => {
    const h = await withSwitches();
    await restarted(h);
    await home(h);
    expect(count(h)).toEqual({ trusted: true, zeros: ['x', 'y', 'z'] });
    expect(h.session.request({ intent: 'setWorkZero', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
    await h.run(4000);
    expect(count(h).zeros).toEqual([]);
    // These were set against the switches.
    await restarted(h);
    await home(h);
    expect(count(h).zeros).toEqual([]);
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
    expect(h.session.request({ intent: 'jog', axes: { x: 1 }, distanceMm: 2, feed: 600 })).toEqual({ allowed: true });
    await h.run(4000);
    expect(at(h, 0)).toBe(2);
    await update(h);
    expect(at(h, 0)).toBe(0);
    expect(h.session.snapshot.overlays).toEqual(['UNKNOWN']);
    expect(count(h).zeros).toEqual(['x', 'y', 'z']);
    expect(h.session.request({ intent: 'setMachinePosition', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
    await h.run(5000);
    expect(h.session.snapshot.base).toBe('IDLE_UNHOMED');
    expect(count(h)).toEqual({ trusted: true, zeros: ['x', 'y', 'z'] });
    expect(h.session.request({ intent: 'setWorkZero', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
    await h.run(4000);
    expect(count(h).zeros).toEqual([]);
  });

  it('also on a page that never saw the board before, and when it was cut off and done again', async () => {
    const { h } = await connected({ unknown: 'update' });
    expect(count(h).zeros).toEqual(['x', 'y', 'z']);
    await update(h);
    expect(count(h).zeros).toEqual(['x', 'y', 'z']);
  });

  it('the check of the machine is still taken, for the restore, and the saved zeros stay open', async () => {
    const { h } = await connected();
    await update(h);
    expect(h.session.request(VERIFY)).toEqual({ allowed: true });
    expect(h.session.snapshot.base).toBe('IDLE_UNHOMED');
    expect(count(h)).toEqual({ trusted: true, zeros: ['x', 'y', 'z'] });
  });
});

it('Set position after a doubt that no restart explains opens the saved zeros too', async () => {
  const { h } = await connected({ unknown: true });
  expect(count(h)).toEqual({ trusted: false, zeros: [] });
  expect(h.session.request({ intent: 'setMachinePosition', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
  await h.run(5000);
  expect(count(h)).toEqual({ trusted: true, zeros: ['x', 'y', 'z'] });
});

it('Set position with nothing in doubt opens none', async () => {
  const { h } = await connected();
  expect(h.session.request({ intent: 'setMachinePosition', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
  await h.run(5000);
  expect(count(h)).toEqual({ trusted: true, zeros: [] });
});

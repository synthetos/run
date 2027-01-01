/**
 * After a restart the saved work zeros keep their numbers and stand somewhere else. Until each one is set again the
 * session itself refuses to start a file that uses it, and to go to it (SAFETY §3, H19, H72).
 */
import { describe, expect, it } from 'vitest';
import { type SessionState, zeroRecord } from '../src/index.ts';
import { onJobResume } from '../src/session/job.ts';
import { confirmFor, load, runUntil } from './jobHarness.ts';
import { ready, tx, withJob } from './jobLayerHarness.ts';
import {
  FILE, ID, REFUSED, RESET, SWITCHES, VERIFY, acknowledged, again, at, connected, count, cutting, done, fromElsewhere, open, pulled, restarted, setPosition, setZero,
} from './restartHarness.ts';
import type { Harness } from './sessionHarness.ts';

const press = (h: Harness) => h.session.startJob([], confirmFor(h));
const refusal = (reason: string) => ({ allowed: false, reason });
const RESTARTED = 'The board restarted. Set X, Y and Z zero again.';

/** A job was cutting when the board restarted; the person then set the position here. */
async function setAfterRestart(): Promise<Harness> {
  const { h } = await connected();
  await cutting(h);
  await restarted(h);
  await setPosition(h);
  return h;
}

describe('Start', () => {
  it('is refused until every axis the file moves is zeroed again, and names those left', async () => {
    const h = await setAfterRestart();
    await load(h, FILE);
    expect(count(h)).toEqual({ trusted: true, zeros: open('restart'), start: { text: RESTARTED, systems: [1], axes: ['x', 'y', 'z'] } });
    expect(press(h)).toMatchObject(refusal(RESTARTED));
    await setZero(h, ['x', 'y']);
    expect(press(h)).toMatchObject(refusal('The board restarted. Set Z zero again.'));
    await setZero(h, ['z']);
    expect(count(h).start).toBeNull();
    expect(press(h)).toEqual({ allowed: true });
  });

  it('counts only the axes the file takes from a zero', async () => {
    const h = await setAfterRestart();
    await load(h, 'G21 G90\nG0 Z5\nM30');
    expect(press(h)).toMatchObject(refusal('The board restarted. Set Z zero again.'));
    await load(h, 'G21 G91\nG0 Z1\nG90\nM30');
    expect(press(h)).toEqual({ allowed: true });
  });

  it('a zero in one system closes that system only', async () => {
    const h = await setAfterRestart();
    await setZero(h);
    expect(count(h).zeros).toEqual(open('restart', undefined, [2, 3, 4, 5, 6]));
    await done(h, { intent: 'selectCoordSystem', system: 2 });
    await load(h, FILE);
    expect(press(h)).toMatchObject(refusal(RESTARTED));
  });

  it('names the system when it is not the one the board is in, and when the file uses more than one', async () => {
    const h = await setAfterRestart();
    await load(h, FILE.replace('G90', 'G90 G55'));
    expect(press(h)).toMatchObject(refusal('The board restarted. Set X, Y and Z zero in G55 again.'));
    const both = FILE.replace('M30', 'G55\nG0 X0 Y0 Z5\nM30');
    await load(h, both);
    expect(press(h)).toMatchObject(refusal('The board restarted. Set X, Y and Z zero in G54 and G55 again.'));
    await setZero(h, ['z']);
    expect(press(h)).toMatchObject(refusal('The board restarted. Set X and Y zero in G54 again.'));
    await setZero(h, ['x', 'y']);
    expect(press(h)).toMatchObject(refusal('The board restarted. Set X, Y and Z zero in G55 again.'));
  });

  it('says that the position was in doubt when no restart was seen', async () => {
    const { h } = await connected({ unknown: true });
    await setPosition(h);
    await load(h, FILE);
    expect(count(h).zeros).toEqual(open('doubt'));
    expect(press(h)).toMatchObject(refusal('The position was in doubt. Set X, Y and Z zero again.'));
  });

  it('the values read at Start decide: the system was changed after the file was checked', async () => {
    const { h, mute } = await connected();
    await cutting(h);
    await restarted(h);
    await setPosition(h);
    await setZero(h);
    await load(h, FILE);
    mute(true);
    fromElsewhere(h, 'G55');
    await h.run(100);
    mute(false);
    expect(press(h)).toEqual({ allowed: true });
    await h.run(3000);
    expect(h.session.snapshot.job).toMatchObject({ phase: 'failed', message: `The job did not start. ${RESTARTED}` });
    expect(at(h, 2)).toBe(0);
  });
});

it('Resume is refused too, and waits for the running time after a silence', async () => {
  const s = withJob(await ready(FILE), { phase: 'paused' });
  const counted = (patch: Partial<SessionState['positionCount']>): SessionState => ({ ...s, positionCount: { ...s.positionCount, ...patch } });
  const resume = (state: SessionState) => onJobResume(tx(state).t, { intent: 'resume' }, 1);
  expect(resume(counted({ zeros: open('restart') }))).toMatchObject({ ...refusal(RESTARTED), remedy: 'Use Stop job to end the job.' });
  expect(resume(counted({ look: true }))).toMatchObject(refusal('The controller is still answering.'));
  expect(resume(s).allowed).toBe(true);
});

it('Go to zero is refused for an open axis of the active system, and the other ways to move are not', async () => {
  const h = await setAfterRestart();
  await setZero(h, ['x']);
  const go = (axes: readonly ('x' | 'y' | 'z')[]) => h.session.request({ intent: 'goToZero', axes, safeZ: 0 });
  expect(go(['x', 'y'])).toMatchObject(refusal('The board restarted. Set Y zero again.'));
  expect(go(['z'])).toMatchObject(refusal('The board restarted. Set Z zero again.'));
  expect(go(['x'])).toEqual({ allowed: true });
  await h.run(5000);
  await done(h, { intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 300 });
  expect(await h.session.request({ intent: 'typedMove', line: 'G1 X1 F600' })).toMatchObject({ allowed: true });
});

describe('the refusal to trust the position', () => {
  it('outlives a lost connection without another restart', async () => {
    const { h } = await connected();
    await cutting(h);
    await restarted(h);
    await pulled(h);
    expect(h.session.snapshot.overlays).toEqual(['UNKNOWN']);
    expect(h.session.request(VERIFY)).toMatchObject(REFUSED);
  });

  it('outlives Disconnect and Connect: the question is asked again', async () => {
    const { h } = await connected();
    await cutting(h);
    await restarted(h);
    await h.session.disconnect();
    await again(h);
    expect(h.session.snapshot).toMatchObject({ base: 'CONNECTED_UNKNOWN', overlays: ['UNKNOWN'] });
    expect(h.session.request(VERIFY)).toMatchObject(REFUSED);
    await setPosition(h);
    await h.session.disconnect();
    await again(h);
    expect(h.session.snapshot).toMatchObject({ base: 'IDLE_UNHOMED', overlays: [] });
  });
});

describe('what this browser kept per board', () => {
  it('a new page: the open zeros are still open', async () => {
    const before = await setAfterRestart();
    await setZero(before, ['x']);
    // Without the last look: this is another simulated board, with a running time of its own (zeroTabs.test.ts has one).
    const kept = { ...zeroRecord(before.session.state.positionCount), look: undefined };
    const { h } = await connected({ zeroRecords: new Map([[ID, kept]]) });
    expect(h.session.snapshot.base).toBe('IDLE_UNHOMED');
    await load(h, FILE);
    expect(press(h)).toMatchObject(refusal('The board restarted. Set Y and Z zero again.'));
    await setZero(h, ['y', 'z']);
    expect(press(h)).toEqual({ allowed: true });
  });

  it('another board has its own, and the record as read at each Connect goes before what this page remembers', async () => {
    const closed = { zeros: {}, switchZeros: {}, frame: [] };
    const other = await connected({ zeroRecords: new Map([['ANOTHER', { ...closed, zeros: open('restart') }]]) });
    expect(count(other.h).zeros).toEqual({});
    const { h } = await connected({ zeroRecords: new Map([[ID, { ...closed, zeros: open('restart') }]]) });
    await setZero(h);
    const own = zeroRecord(h.session.state.positionCount);
    await h.session.disconnect();
    await again(h, { zeroRecords: new Map([[ID, own]]) });
    expect(count(h).zeros).toEqual(open('restart', undefined, [2, 3, 4, 5, 6]));
    await h.session.disconnect();
    await again(h, { zeroRecords: new Map([[ID, { ...own, zeros: open('restart') }]]) });
    expect(count(h).zeros).toEqual(open('restart'));
  });

  it('the record counts once per connection: a fault and its check bring back no zero that was set since', async () => {
    const { h } = await connected({ zeroRecords: new Map([[ID, { zeros: {}, switchZeros: {}, frame: [] }]]) });
    await cutting(h);
    await restarted(h);
    expect(count(h).zeros).toEqual(open('restart'));
  });
});

describe('Set position as the answer to the position question', () => {
  it('opens the zeros after a lost cable, also when the board is known to have stayed on', async () => {
    const { h } = await connected();
    await h.run(30_000);
    await setZero(h);
    await pulled(h);
    expect(h.session.snapshot).toMatchObject({ overlays: ['UNKNOWN'], positionCount: { trusted: true, zeros: {} } });
    await setPosition(h);
    await load(h, FILE);
    expect(count(h).zeros).toEqual(open('doubt'));
    expect(press(h)).toMatchObject(refusal('The position was in doubt. Set X, Y and Z zero again.'));
  });

  it('opens none when nothing was asked', async () => {
    const { h } = await connected();
    await setZero(h);
    await setPosition(h);
    expect(count(h).zeros).toEqual({});
  });
});

describe('homing by switches', () => {
  async function home(h: Harness): Promise<void> {
    expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
    await h.run(400);
    expect(h.session.request({ intent: 'home', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
    expect(await runUntil(h, () => h.session.snapshot.base === 'IDLE_HOMED', 120_000)).toBe(true);
  }

  it('brings back the zeros that were set while the axis was homed, in the system they were set in', async () => {
    const { h } = await connected({}, { eeprom: SWITCHES });
    await home(h);
    await setZero(h);
    await restarted(h);
    await home(h);
    expect(count(h)).toEqual({ trusted: true, zeros: open('restart', undefined, [2, 3, 4, 5, 6]), start: null });
  });

  it('brings back none that was set before the axis was homed', async () => {
    const { h } = await connected({}, { eeprom: SWITCHES });
    await setZero(h);
    await home(h);
    await restarted(h);
    await home(h);
    expect(count(h).zeros).toEqual(open('restart'));
  });
});

describe('a silence that hid a restart', () => {
  it('while idle: jog and Start wait for the running time, which shows it', async () => {
    const { h, mute } = await connected();
    await done(h, { intent: 'jog', axes: { z: 1 }, distanceMm: 5, feed: 600 });
    mute(true);
    h.device.receive(RESET, false);
    expect(await runUntil(h, () => h.session.snapshot.overlays.includes('STALE'), 30_000)).toBe(true);
    // One jog's worth away from 0: the position alone would prove nothing.
    fromElsewhere(h, 'G91 G0 X1');
    await h.run(2000);
    mute(false);
    expect(h.session.read(['stat'])).toEqual({ allowed: true });
    expect(await runUntil(h, () => !h.session.snapshot.overlays.includes('STALE'), 5000, 1)).toBe(true);
    expect(h.session.request({ intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 300 }).allowed).toBe(false);
    await h.run(1000);
    expect(h.session.snapshot.fault?.detail).toMatch(/restarted/);
    await acknowledged(h);
    expect(h.session.request(VERIFY)).toMatchObject(REFUSED);
  });

  it('a silence without a restart holds nothing up', async () => {
    const { h, mute } = await connected();
    mute(true);
    expect(await runUntil(h, () => h.session.snapshot.overlays.includes('STALE'), 30_000)).toBe(true);
    mute(false);
    await h.run(3000);
    expect(h.session.snapshot).toMatchObject({ base: 'IDLE_UNHOMED', overlays: [], fault: null });
    await done(h, { intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 300 });
  });

  it('a running time the board refuses, its line damaged on the way, holds nothing up either', async () => {
    const { h, mute } = await connected();
    mute(true);
    expect(await runUntil(h, () => h.session.snapshot.overlays.includes('STALE'), 30_000)).toBe(true);
    const { up } = h.session.state.positionCount;
    const send = h.endpoint.hostWrite.bind(h.endpoint);
    let damaged = 0;
    h.endpoint.hostWrite = (bytes) => {
      const line = new TextDecoder().decode(bytes);
      if (!line.startsWith('{"rt"')) return send(bytes);
      damaged += 1;
      return send(new TextEncoder().encode(line.replace('"rt"', '"r~"')));
    };
    mute(false);
    // An answer ends the silence before the next heartbeat, which would bring the running time itself.
    expect(h.session.read(['stat'])).toEqual({ allowed: true });
    expect(await runUntil(h, () => damaged > 0 && h.session.state.expected.length === 0, 900, 1)).toBe(true);
    expect(h.session.state.positionCount).toMatchObject({ look: undefined, up });
    await h.run(3000);
    expect(damaged).toBe(1);
    expect(h.session.snapshot).toMatchObject({ base: 'IDLE_UNHOMED', overlays: [], fault: null });
    await done(h, { intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 300 });
  });

  it.each([1500, 2000, 3000, 5000])('during a job, %i ms long: the job does not run on', async (ms) => {
    const { h, mute } = await connected();
    await cutting(h, FILE.replace('G1 X20', 'G1 X20\nG1 X2\nG1 X20\nG1 X2'));
    mute(true);
    h.device.receive(RESET, false);
    await h.run(ms);
    mute(false);
    await h.run(5000);
    expect(h.session.snapshot.overlays).toContain('FAULT');
    await acknowledged(h);
    expect(h.session.request(VERIFY)).toMatchObject(REFUSED);
  });
});

describe('after a firmware update', () => {
  async function updated(): Promise<Harness> {
    const { h } = await connected();
    await h.session.disconnect();
    h.device.receive(RESET, false);
    await h.run(3000);
    await again(h, { unknown: 'update' });
    return h;
  }

  it('"It hasn\'t moved" is refused, as after any restart', async () => {
    const h = await updated();
    expect(h.session.request(VERIFY)).toMatchObject(REFUSED);
    await setPosition(h);
    expect(count(h)).toMatchObject({ trusted: true, zeros: open('restart') });
  });

  it('homing can still bring back what the record says was set on a switch', async () => {
    const { h } = await connected();
    await h.session.disconnect();
    h.device.receive(RESET, false);
    await h.run(3000);
    await again(h, { unknown: 'update', zeroRecords: new Map([[ID, { zeros: {}, switchZeros: { 1: { x: true } }, frame: ['x'] }]]) });
    expect(h.session.state.positionCount).toMatchObject({ zeros: open('restart'), switchZeros: { 1: { x: true } }, frame: [] });
  });

  it('the check before the restore lets settings be written and nothing move', async () => {
    const h = await updated();
    expect(h.session.request({ intent: 'positionVerify', forRestore: true })).toEqual({ allowed: true });
    expect(h.session.snapshot).toMatchObject({ base: 'CONNECTED_UNKNOWN', overlays: [] });
    expect(count(h).trusted).toBe(false);
    h.session.read(['x']);
    await h.run(500);
    await done(h, { intent: 'settingsWrite', key: 'xtm', value: 200 });
    expect(h.session.snapshot.settingWrite).toMatchObject({ outcome: 'verified' });
    expect(h.session.request({ intent: 'jog', axes: { z: 1 }, distanceMm: 1, feed: 300 }).allowed).toBe(false);
    await done(h, { intent: 'setMachinePosition', axes: ['x'] });
    expect(h.session.snapshot.base).toBe('CONNECTED_UNKNOWN');
    h.session.restoreEnded();
    expect(h.session.snapshot.overlays).toEqual(['UNKNOWN']);
    await setPosition(h);
    expect(h.session.snapshot).toMatchObject({ base: 'IDLE_UNHOMED', overlays: [] });
    h.session.restoreEnded();
    expect(h.session.snapshot.overlays).toEqual([]);
  });
});

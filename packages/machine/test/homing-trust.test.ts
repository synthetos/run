import { expect, it } from 'vitest';
import { checkWrite, droView } from '../src/index.ts';
import { axisHomedHere } from '../src/session/homedAxes.ts';
import { JOBS_RELEASE_NO_FI, writes } from './jobHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED, probeHarness } from './probeHarness.ts';
import { PORT } from './simTransport.ts';

async function board(aam = 0) {
  const fb = 450.07;
  return probeHarness({
    device: { build: { ...BUILD_450_02, fb } },
    session: { release: { ...JOBS_RELEASE_NO_FI, settings: true }, manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
    eeprom: { xam: 1, yam: 1, zam: 1, aam, asx: 1, asv: 500, atm: 20, xsx: 1, xsv: 1500, xtm: 20, ysx: 1, ysv: 1500, ytm: 20, zsn: 0, zsx: 1, zsv: 400, ztn: 0, ztm: 20 },
  });
}

it.each([false, true])('450.07 Home Z alone cannot establish X or Y (previous manual origin %s)', async previous => {
  const h = await board();
  if (previous) {
    expect(h.session.request({ intent: 'setMachinePosition', axes: ['x', 'y', 'z'] })).toEqual({ allowed: true });
    await h.run(1000);
    expect(writes(h)).toContain('G28.3 X0 Y0 Z0');
    expect(h.session.state.values['hom']?.value).toMatchObject({ x: 1, y: 1, z: 1 });
    expect((await h.session.disconnect()).allowed).toBe(true);
    void h.session.connect(PORT, { unknown: true });
    await h.run(3000);
    expect(h.session.snapshot.base).toBe('CONNECTED_UNKNOWN');
  }
  expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
  await h.run(400);
  expect(h.session.request({ intent: 'home', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(10000);
  expect(writes(h)).toContain('G28.2 Z0');
  const state = h.session.state;
  expect(state.values['hom']?.value).toMatchObject({ e: 1, x: Number(previous), y: Number(previous), z: 1 });
  expect(state.live.home).toBe(1);
  expect(h.session.snapshot.missingSwitchAxes).toEqual(['x', 'y']);
  expect(droView(h.session.snapshot, 15000).axes.slice(0, 3).map(a => a.homed)).toEqual([false, false, true]);
  expect(state.notices.homedAxes).toEqual(['z']);
  expect(state.notices.change).toMatchObject({ kind: 'done', text: 'Homed Z. Machine position is set from the switches.' });
  expect(axisHomedHere(state, 'X')).toBe(false);
  expect(axisHomedHere(state, 'Y')).toBe(false);
  if (!previous) {
    const step = { intent: 'jog', feed: 300, distanceMm: 1 } as const;
    expect(h.session.request({ ...step, axes: { z: 1 } })).toMatchObject({ allowed: false, reason: 'Z would go past its travel limit.' });
    expect(h.session.request({ ...step, axes: { z: -1 } }).allowed).toBe(true);
  }
  expect(state.base).toBe(previous ? 'CONNECTED_UNKNOWN' : 'IDLE_UNHOMED');
});

it('ignores a board-only rotary A axis and never certifies unread configuration', async () => {
  const h = await board(3);
  expect(h.session.snapshot.missingSwitchAxes).toBeNull();
  expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
  await h.run(400);
  expect(h.session.snapshot.missingSwitchAxes).toEqual(['x', 'y', 'z']);
});

it('accumulates separate searches and revokes the reference before a changed switch can be used', async () => {
  const h = await board(3);
  expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
  await h.run(500);
  for (const axis of ['z', 'x', 'y'] as const) {
    expect(h.session.request({ intent: 'home', axes: [axis] })).toEqual({ allowed: true });
    await h.run(10000);
    expect(writes(h)).toContain('G28.2 ' + axis.toUpperCase() + '0');
    expect(axisHomedHere(h.session.state, axis)).toBe(true);
    expect(h.session.snapshot.base).toBe(axis === 'y' ? 'IDLE_HOMED' : 'IDLE_UNHOMED');
  }
  const { epoch, identity } = h.session.state;
  h.session.bindRotary(epoch, String(identity?.id), 1);
  expect(h.session.snapshot.base).toBe('IDLE_UNHOMED');
  expect(h.session.snapshot.missingSwitchAxes).toEqual(['a']);
  h.session.bindRotary(epoch, null, 2);
  expect(h.session.snapshot.base).toBe('IDLE_HOMED');
  expect(h.session.request({ intent: 'settingsWrite', key: 'sl', value: 1 })).toEqual({ allowed: true });
  await h.run(500);
  expect(h.session.snapshot.settingWrite).toMatchObject({ outcome: 'verified', readBack: 1 });
  expect(h.session.snapshot.base).toBe('IDLE_HOMED');
  expect(h.session.request({ intent: 'settingsWrite', key: 'xsx', value: 0 })).toEqual({ allowed: true });
  await h.run(500);
  expect(h.session.snapshot.settingWrite).toMatchObject({ outcome: 'verified', readBack: 0 });
  expect(h.session.snapshot.base).toBe('IDLE_UNHOMED');
  expect(axisHomedHere(h.session.state, 'x')).toBe(false);
});

it('uses a newer individual axis mode read and excludes only disabled axes', async () => {
  const h = await board(3);
  expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
  await h.run(500);
  expect(h.session.request({ intent: 'settingsWrite', key: 'aam', value: 0 })).toEqual({ allowed: true });
  await h.run(500);
  expect(h.session.snapshot.settingWrite).toMatchObject({ outcome: 'verified', readBack: 0 });
  expect(h.session.snapshot.missingSwitchAxes).toEqual(['x', 'y', 'z']);
});

const rotary = { intent: 'jog', axes: { x: 1, a: 1 }, distanceMm: 1, feed: 100 } as const;
it('cannot jog A without a rotary profile or with an old binding, including a piece awaiting write', async () => {
  const h = await board(1);
  const session = h.session;
  session.read(['x', 'y', 'z', 'a']);
  await h.run(400);
  const { epoch, identity } = session.state;
  const id = String(identity?.id);
  expect(session.request(rotary).allowed).toBe(false);
  expect(session.request({ intent: 'home', axes: ['a'] })).toMatchObject({ allowed: false, reason: 'Choose a machine on the Job page first.' });
  expect(session.request({ intent: 'setMachinePosition', axes: ['a'] }).allowed).toBe(false);
  session.bindRotary(epoch - 1, id, 1);
  session.bindRotary(epoch, id + 'x', 2);
  expect(session.request(rotary).allowed).toBe(false);
  session.bindRotary(epoch, id, 3);
  expect(session.snapshot.missingSwitchAxes).toEqual(['x', 'y', 'z', 'a']);
  expect(session.request(rotary)).toEqual({ allowed: true });
  const emitted = session.state;
  const bytes = new TextEncoder().encode('G21 G91 G1 X1 A1 F100\n');
  const check = () => checkWrite(session.state, emitted, JOBS_RELEASE_NO_FI, bytes, 'motion', 'jog');
  expect(check()).toBeUndefined();
  session.bindRotary(epoch, null, 4);
  session.bindRotary(epoch, id, 3);
  expect(check()?.kind).toBe('denied');
  session.bindRotary(epoch, id, 5);
  expect(check()?.kind).toBe('denied');
});

it.each([0, 2])('does not allow an A jog with board mode %i even for a rotary profile', async mode => {
  const h = await board(mode);
  const s = h.session;
  s.read(['x', 'y', 'z', 'a']);
  await h.run(400);
  s.bindRotary(s.state.epoch, String(s.state.identity?.id), 1);
  expect(s.snapshot.missingSwitchAxes).toEqual(['x', 'y', 'z', 'a']);
  expect(s.request(rotary).allowed).toBe(false);
});

it('requires a fresh A search after changing the bound machine, even on the same board', async () => {
  const h = await board(3);
  const session = h.session;
  const { epoch, identity } = session.state;
  const id = String(identity?.id);
  session.bindRotary(epoch, id, 1);
  expect(session.request(rotary).allowed).toBe(false);
  session.read(['x', 'y', 'z', 'a']);
  await h.run(400);
  expect(session.request({ intent: 'home', axes: ['a'] })).toEqual({ allowed: true });
  await h.run(10000);
  expect(axisHomedHere(session.state, 'a')).toBe(true);
  expect(session.snapshot.rotaryAvailable).toBe(true);
  session.bindRotary(epoch, null, 2);
  expect(session.snapshot.rotaryAvailable).toBe(false);
  expect(axisHomedHere(session.state, 'a')).toBe(false);
  session.bindRotary(epoch, id, 3);
  expect(axisHomedHere(session.state, 'a')).toBe(false);
  await session.disconnect();
  session.bindRotary(epoch, id, 4);
  expect(session.snapshot.rotaryAvailable).toBe(false);
});

it('finishing Home Z retires only the Z part of a zero read back on this connection', async () => {
  const h = await board();
  expect(h.session.request({ intent: 'setWorkZero', axes: ['x', 'z'] }).allowed).toBe(true);
  await h.run(2500);
  expect(h.session.snapshot.notices.workZeros?.[1]?.z).toBeDefined();
  expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
  await h.run(400);
  expect(h.session.request({ intent: 'home', axes: ['z'] }).allowed).toBe(true);
  await h.run(10000);
  expect(h.session.snapshot.notices.homedAxes).toContain('z');
  expect(h.session.snapshot.notices.workZeros?.[1]).toEqual({ x: expect.any(Number) });
});

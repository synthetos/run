import { expect, it } from 'vitest';
import { droView } from '../src/index.ts';
import { axisHomedHere } from '../src/session/homedAxes.ts';
import { JOBS_RELEASE_NO_FI, writes } from './jobHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED, probeHarness } from './probeHarness.ts';
import { PORT } from './simTransport.ts';

async function board(aam = 0) {
  const fb = 450.07;
  return probeHarness({
    device: { build: { ...BUILD_450_02, fb } },
    session: { release: { ...JOBS_RELEASE_NO_FI, settings: true }, manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
    eeprom: { xam: 1, yam: 1, zam: 1, aam, xsx: 1, xsv: 1500, xtm: 20, ysx: 1, ysv: 1500, ytm: 20, zsn: 0, zsx: 1, zsv: 400, ztn: 0, ztm: 20 },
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
  expect(axisHomedHere(state, 'X')).toBe(false);
  expect(axisHomedHere(state, 'Y')).toBe(false);
  expect(state.base).toBe(previous ? 'CONNECTED_UNKNOWN' : 'IDLE_UNHOMED');
});

it('includes the default rotary A axis and never certifies unread configuration', async () => {
  const h = await board(3);
  expect(h.session.snapshot.missingSwitchAxes).toBeNull();
  expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
  await h.run(400);
  expect(h.session.snapshot.missingSwitchAxes).toEqual(['x', 'y', 'z', 'a']);
});

it('accumulates separate searches and revokes the reference before a changed switch can be used', async () => {
  const h = await board();
  expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
  await h.run(500);
  for (const axis of ['z', 'x', 'y'] as const) {
    expect(h.session.request({ intent: 'home', axes: [axis] })).toEqual({ allowed: true });
    await h.run(10000);
    expect(writes(h)).toContain('G28.2 ' + axis.toUpperCase() + '0');
    expect(axisHomedHere(h.session.state, axis)).toBe(true);
    expect(h.session.snapshot.base).toBe(axis === 'y' ? 'IDLE_HOMED' : 'IDLE_UNHOMED');
  }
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

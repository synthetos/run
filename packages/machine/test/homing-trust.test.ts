import { expect, it } from 'vitest';
import { axisHomedHere } from '../src/session/homedAxes.ts';
import { writes } from './jobHarness.ts';
import { BUILD_450_02, EN_450_02_APPROVED, probeHarness } from './probeHarness.ts';
import { PORT } from './simTransport.ts';

async function board() {
  const fb = 450.07;
  return probeHarness({
    device: { build: { ...BUILD_450_02, fb } },
    session: { manifest: { ...EN_450_02_APPROVED, builds: EN_450_02_APPROVED.builds.map(b => ({ ...b, fb })) } },
    eeprom: { xam: 1, yam: 1, zam: 1, aam: 0, xsx: 1, ysn: 1, zsn: 0, zsx: 1, zsv: 400, ztn: 0, ztm: 20 },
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
  expect(state.notices.homedAxes).toEqual(['z']);
  expect(axisHomedHere(state, 'X')).toBe(false);
  expect(axisHomedHere(state, 'Y')).toBe(false);
  expect(state.base).toBe(previous ? 'CONNECTED_UNKNOWN' : 'IDLE_UNHOMED');
});

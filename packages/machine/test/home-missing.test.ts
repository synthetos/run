import { expect, it } from 'vitest';
import { probeHarness } from './probeHarness.ts';

it('reports an asynchronous homing failure and does not trust the endpoint as homed', async () => {
  const h = await probeHarness({ device: { missingHomeSwitch: 'z' }, eeprom: { zsn: 0, zsx: 1, zsv: 600, ztm: 10, ztn: 0, zlb: 2 } });
  h.session.read(['z']);
  await h.run(300);
  expect(h.session.request({ intent: 'home', axes: ['z'] }).allowed).toBe(true);
  await h.run(4000);
  const s = h.session.snapshot;
  expect(s.notices.change).toMatchObject({ kind: 'failed', text: 'Homing failed on Z. Check the home switch and its wiring.' });
  expect(s.notices.motion?.text).toBe(s.notices.change?.text);
  expect(s.base).toBe('CONNECTED_UNKNOWN');
  expect(s.live.interruptedHome).toEqual(['z']);
  expect(s.live.mpo).toEqual({});
  expect(s.live.pos).toEqual({});
  expect(s.notices.homedAxes ?? []).toEqual([]);
});

it('can refuse an unconfigured Home before saving, and counts even an idle Stop', async () => {
  const h = await probeHarness({ eeprom: { zsn: 0, zsx: 0 } });
  h.session.read(['z']);
  await h.run(300);
  const preview = h.session.homeCheck.preview(['z']);
  expect(preview?.allowed).toBe(false);
  expect(h.session.request({ intent: 'home', axes: ['z'] })).toEqual(preview);
  const count = h.session.homeCheck.stops;
  h.session.stopJob();
  expect(h.session.homeCheck.stops).toBe(count + 1);
});

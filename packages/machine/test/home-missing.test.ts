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
  expect(s.notices.homedAxes ?? []).toEqual([]);
});

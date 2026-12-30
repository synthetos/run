import { simFirmwareImage } from '@synthetos/testkit';
import { expect, it } from 'vitest';
import { rig } from './firmwareRig.ts';

// v8 on 380.08, 2026-12-30 run-connect/run-connect-380.08.txt capture.
it('keeps the 380.08 reset advice reachable without retrying or writing past the guarded probe', async () => {
  const build = { fb: 380.08, fv: 0.96, hv: 8, layout: 38008 };
  const r = rig({ board: { flash: simFirmwareImage(build, 0x8000, 38008) } });
  await r.connect();
  expect(r.host.session.snapshot.probe?.legacySyntax).toBe(true);
  expect(r.host.session.snapshot.overlays).toContain('ORPHANED_MOTION');
  expect(new TextDecoder().decode(r.endpoint.transcript.bytesOf('host-write'))).toBe('\x1bS\n{sr:null}\n');
});

import { expect, it } from 'vitest';
import { readOnlyNotice } from '../src/index.ts';
import { harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

it.each(['boot', 'ready'] as const)('a v8 on 440.20 is recognized for update only (%s)', async start => {
  const h = harness('440', { device: { start, stockBuild: 440.20 } });
  void h.session.connect(PORT);
  await h.run(3000);
  const s = h.session.snapshot;
  expect(s.identity).toMatchObject({ fb: 440.20, hv: 8 });
  expect(s.classification).toMatchObject({ dialectId: 'tinyg-440', mode: 'readOnly', upgradeOffer: true });
  expect(s.overlays).toEqual(['READ_ONLY']);
  expect(readOnlyNotice(s)).toContain('build 440.20');
  expect(readOnlyNotice(s)).not.toContain('440.21');
});

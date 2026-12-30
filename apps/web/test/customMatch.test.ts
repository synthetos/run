import { expect, it } from 'vitest';
import { pickedFirmware } from '../src/firmware/imageVerification.ts';
import { releaseList, sim } from './firmwareRig.ts';

it('recognises a renamed local release by exact bytes on the bound hardware only', async () => {
  const list = await releaseList(450.01);
  const x = await sim('update');
  const bytes = new TextEncoder().encode(x.hex);
  const name = 'renamed.hex';
  const match = await pickedFirmware(name, bytes, list, 99);
  expect(match).toMatchObject({ kind: 'release', image: { from: 'local', hex: x.hex, release: { file: x.file, sha256: x.sha256 } } });
  for (const hv of [8, null]) expect(await pickedFirmware(name, bytes, list, hv)).toMatchObject({ kind: 'custom', name, sha256: x.sha256 });
  const changed = bytes.slice();
  changed[1] = changed[1]! ^ 1;
  expect((await pickedFirmware(name, changed, list, 99)).kind).toBe('custom');
  expect((await pickedFirmware(name, new Uint8Array([239, 187, 191, ...bytes]), list, 99)).kind).toBe('custom');
  expect((await pickedFirmware(name, bytes, null, 99)).kind).toBe('custom');
});

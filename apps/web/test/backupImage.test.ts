import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseIntelHex, sha256Hex, toIntelHex, X192A3 } from '@synthetos/flasher';
import { inspectImage, refusal } from '../src/firmware/backupImage.ts';
import { backupDigests } from '../src/firmware/backupDigests.ts';

function bytesOf(name: string) {
  const parsed = parseIntelHex(readFileSync(new URL('../../../firmware/sim/' + name, import.meta.url), 'utf8'), X192A3);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
  return parsed.image.bytes;
}

async function inspect(bytes: Uint8Array, interrupted = false) {
  const hex = toIntelHex(bytes, X192A3);
  return inspectImage(hex, await sha256Hex(hex), 450.07, interrupted);
}

it('rejects a legacy mixed read with valid HEX, valid hash and the xboot stub instead of application page zero', async () => {
  const bytes = bytesOf('sim-edge-next-450.01.hex');
  const other = bytesOf('sim-edge-next-450.02.hex');
  bytes.set(other.subarray(32 * X192A3.pageBytes), 32 * X192A3.pageBytes);
  bytes.fill(255, 0, X192A3.pageBytes);
  // Page 0 from bench g3-3-backup-2334.hex (SHA-256 c6d10e7c…93dc77bf), synthetic payload.
  bytes.set([0x0d, 0x94, 0x00, 0x80]);
  const facts = await inspect(bytes);
  expect(facts).toMatchObject({ imageKind: 'incomplete', fb: null });
  expect(refusal(facts.imageKind)).toContain('unfinished update');
});

it('reports the decoded image version, never the cached running version, and never restores an unfinished read', async () => {
  const bytes = bytesOf('sim-edge-next-450.02.hex');
  const hash = await sha256Hex(bytes);
  backupDigests.set(hash, 450.02);
  try {
    expect(await inspect(bytes)).toEqual({ imageKind: 'release', fb: 450.02, imageDigest: hash });
    expect(await inspect(bytes, true)).toEqual({ imageDigest: hash, imageKind: 'incomplete', fb: null });
  } finally { backupDigests.delete(hash); }
});

it('distinguishes custom firmware and broken records', async () => {
  const custom = await inspect(bytesOf('sim-custom-450.90.hex'));
  expect(custom.imageKind).toBe('custom');
  expect(refusal(custom.imageKind)).toBeNull();
  const bad = await inspectImage('bad', 'bad', 450.07);
  expect(bad.fb).toBeNull();
  expect(refusal(bad.imageKind)).toContain('unfinished update');
  const mismatch = await inspectImage(toIntelHex(bytesOf('sim-custom-450.90.hex'), X192A3), 'bad', 450.07);
  expect(refusal(mismatch.imageKind)).toBe("This copy changed after it was saved, so it can't be put back.");
});

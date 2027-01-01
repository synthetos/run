import { INCOMPLETE_IMAGE, parseIntelHex, sha256Hex, startsInBootloader, X192A3 } from '@synthetos/flasher';
import { backupDigests, programs } from './backupDigests.ts';

const UNVERIFIED = "This copy changed after it was saved, so it can't be put back.";

export type ImageKind = 'release' | 'custom' | 'incomplete' | 'unverified';

// A matching program does not verify the complete backup or change its restore path.
export async function programMatch(bytes: Uint8Array, releases: typeof programs) {
  let match;
  for (const { end, digest, fb } of releases) {
    if (end >= bytes.length || await sha256Hex(bytes.subarray(0,end)) !== digest) continue;
    if (match) return undefined;
    let extra = 0;
    for (const byte of bytes.subarray(end)) if (byte !== 255) extra++;
    match = { fb, extra };
  }
  return match?.extra ? match : undefined;
}

export async function inspectImage(hex: string, digest: string, reported: number | null, interrupted = false) {
  const parsed = parseIntelHex(hex, X192A3);
  if (!parsed.ok) return { imageKind: 'incomplete' as const, fb: null, imageDigest: null };
  const intact = await sha256Hex(hex) === digest;
  const imageDigest = intact ? await sha256Hex(parsed.image.bytes) : null;
  if (interrupted || startsInBootloader(parsed.image.bytes, X192A3)) return { imageKind: 'incomplete' as const, fb: null, imageDigest };
  if (imageDigest === null) return { imageKind: 'unverified' as const, fb: null, imageDigest };
  const fb = backupDigests.get(imageDigest);
  if (fb !== undefined) return { imageKind: 'release' as const, fb, imageDigest };
  const program = await programMatch(parsed.image.bytes, programs);
  return { imageKind: 'custom' as const, fb: reported, imageDigest, ...(program ? { program } : {}) };
}

export function refusal(kind: ImageKind | undefined): string | null {
  if (kind === 'incomplete') return INCOMPLETE_IMAGE;
  return kind === 'unverified' ? UNVERIFIED : null;
}

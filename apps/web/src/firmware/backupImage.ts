import { INCOMPLETE_IMAGE, parseIntelHex, sha256Hex, startsInBootloader, X192A3 } from '@synthetos/flasher';
import { backupDigests } from './backupDigests.ts';

const UNVERIFIED = "This copy changed after it was saved, so it can't be put back.";

export type ImageKind = 'release' | 'custom' | 'incomplete' | 'unverified';

export async function inspectImage(hex: string, digest: string, reported: number | null, interrupted = false) {
  const parsed = parseIntelHex(hex, X192A3);
  if (!parsed.ok) return { imageKind: 'incomplete' as const, fb: null, imageDigest: null };
  const intact = await sha256Hex(hex) === digest;
  const imageDigest = intact ? await sha256Hex(parsed.image.bytes) : null;
  if (interrupted || startsInBootloader(parsed.image.bytes, X192A3)) return { imageKind: 'incomplete' as const, fb: null, imageDigest };
  if (imageDigest === null) return { imageKind: 'unverified' as const, fb: null, imageDigest };
  const fb = backupDigests.get(imageDigest);
  return fb === undefined ? { imageKind: 'custom' as const, fb: reported, imageDigest } : { imageKind: 'release' as const, fb, imageDigest };
}

export function refusal(kind: ImageKind | undefined): string | null {
  if (kind === 'incomplete') return INCOMPLETE_IMAGE;
  return kind === 'unverified' ? UNVERIFIED : null;
}

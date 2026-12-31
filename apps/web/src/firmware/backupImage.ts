import { INCOMPLETE_IMAGE, parseIntelHex, sha256Hex, startsInBootloader, X192A3 } from '@synthetos/flasher';
import { backupDigests } from './backupDigests.ts';

const UNVERIFIED = "This copy changed after it was saved, so it can't be put back.";

export type ImageKind = 'release' | 'custom' | 'incomplete' | 'unverified';

export async function inspectImage(hex: string, digest: string, reported: number | null, interrupted = false) {
  if (interrupted) return { imageKind: 'incomplete' as const, fb: null };
  const parsed = parseIntelHex(hex, X192A3);
  if (!parsed.ok || startsInBootloader(parsed.image.bytes, X192A3)) return { imageKind: 'incomplete' as const, fb: null };
  if (await sha256Hex(hex) !== digest) return { imageKind: 'unverified' as const, fb: null };
  const fb = backupDigests.get(await sha256Hex(parsed.image.bytes));
  return fb === undefined ? { imageKind: 'custom' as const, fb: reported } : { imageKind: 'release' as const, fb };
}

export function refusal(kind: ImageKind | undefined): string | null {
  if (kind === 'incomplete') return INCOMPLETE_IMAGE;
  return kind === 'unverified' ? UNVERIFIED : null;
}

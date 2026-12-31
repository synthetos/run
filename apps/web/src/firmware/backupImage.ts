import { bootloaderJump, parseIntelHex, sha256Hex, X192A3 } from '@synthetos/flasher';
import { backupDigests } from './backupDigests.ts';

export const INCOMPLETE = "Taken during an unfinished update. It can't be put back.";
export const UNVERIFIED = "Run can't match this to a release, so it can't be put back.";

export type ImageKind = 'release' | 'custom' | 'incomplete' | 'unverified';

// The planner replaces page zero before touching any other page. The
// application reset vector returns only after the remaining pages verify.
export function hasStub(bytes: Uint8Array): boolean {
  return bootloaderJump(X192A3).every((v, i) => v === bytes[i]);
}

export async function inspectImage(hex: string, digest: string, reported: number | null, interrupted = false) {
  if (interrupted) return { imageKind: 'incomplete' as const, fb: null };
  const parsed = parseIntelHex(hex, X192A3);
  if (!parsed.ok || hasStub(parsed.image.bytes)) return { imageKind: 'incomplete' as const, fb: null };
  if (await sha256Hex(hex) !== digest) return { imageKind: 'unverified' as const, fb: null };
  const fb = backupDigests.get(await sha256Hex(parsed.image.bytes));
  return fb === undefined ? { imageKind: 'custom' as const, fb: reported } : { imageKind: 'release' as const, fb };
}

export function refusal(kind: ImageKind | undefined): string | null {
  if (kind === 'incomplete') return INCOMPLETE;
  return kind === 'unverified' ? UNVERIFIED : null;
}

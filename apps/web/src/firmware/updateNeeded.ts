/** Display-only checks for the update-needed offer; never grants control or permission to flash. */
import { SUPPORTED_TINYG_BUILDS, belowMinimum, dialectById, mapStat, type FirmwareReleases } from '@synthetos/protocol';
import type { SnapshotMessage } from '../machine-worker/rpc.ts';
type Snapshot = SnapshotMessage['snapshot'];

/** The read-only reasons a listed TinyG release fixes (the strip and the Position card say "Update required"). */
export const UPDATE_FIXES: readonly string[] = Object.freeze(['en-not-approved', 'tg440-not-approved', 'stock-449']);

export const NEWER_BUILD = "Run doesn't support this firmware yet. Read only for now.";

export function newerBuild(s: Snapshot): boolean {
  return s.classification?.reason === 'en-not-approved' && Number(s.identity?.fb) > Math.max(...SUPPORTED_TINYG_BUILDS);
}

export function firmwareNeeded(s: Snapshot, releases: FirmwareReleases, hv: number, fb: number): boolean {
  if (newerBuild(s)) return false;
  return belowMinimum(releases, hv, fb).below ||
    (s.classification?.mode === 'readOnly' && UPDATE_FIXES.includes(s.classification.reason));
}

/** A read-only session can stay CONNECTED_UNKNOWN even when the controller is alarmed. */
export function neededOfferAtRest(s: Snapshot): boolean {
  const dialect = s.classification?.dialectId == null ? null : dialectById(s.classification.dialectId);
  if (dialect == null || s.live.stat === undefined) return false;
  const state = mapStat(dialect, s.live.stat);
  return (state === 'idle' || state === 'end') && s.live.vel === 0 &&
    s.live.qr === dialect.limits.plannerBlocks && (s.live.hold === undefined || s.live.hold === 0);
}

import type { SnapshotMessage } from '../machine-worker/rpc.ts';
import { allowed, CURRENT_RELEASE } from '@synthetos/safety';

type SessionSnapshot = SnapshotMessage['snapshot'];

/** Finished receipts remain on screen but do not occupy the machine. */
export function unfinishedWork(s: SessionSnapshot): boolean {
  return Boolean(s.motion || (s.settingWrite && s.settingWrite.phase !== 'done') ||
    (s.job && !['done', 'failed', 'stopped'].includes(s.job.phase)));
}

/** A normal firmware offer needs the same idle session on both pages.
 * Detected bootloader recovery has its own gate. */
export function flashWorkRefusal(s: SessionSnapshot, flasher: boolean): string | null {
  const decision = allowed({ base: s.base, overlays: s.overlays, classified: s.classification !== null, enqCapable: false }, 'flash', { ...CURRENT_RELEASE, flash: flasher });
  if (!decision.allowed) return decision.reason;
  return unfinishedWork(s) ? 'Something else is in progress: a move, a job or a settings write.' : null;
}

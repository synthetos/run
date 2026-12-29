import type { SessionSnapshot } from '@synthetos/machine';

/** Finished receipts remain on screen but do not occupy the machine. */
export function unfinishedWork(s: SessionSnapshot): boolean {
  return Boolean(s.motion || (s.settingWrite && s.settingWrite.phase !== 'done') ||
    (s.job && !['done', 'failed', 'stopped'].includes(s.job.phase)));
}

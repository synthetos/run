import type { BackupFile } from '../live/backup.ts';

/** The checklist's own backup and the updater's backup refuse with the same words. */
export const INCOMPLETE_BACKUP = 'Some settings did not answer. Reconnect and complete the backup before updating.';

/**
 * The open page writes nothing until the backup the updater stored before the update holds every setting. It runs
 * after the backup is stored and before the worker is asked to begin; a refusal ends the update with this message.
 * A board whose settings cannot be read (null) keeps the raw EEPROM and firmware backup the flasher takes itself.
 */
export async function requireCompleteBackup(file: BackupFile | null): Promise<boolean> {
  if (file !== null && file.unanswered.length > 0) throw new Error(INCOMPLETE_BACKUP);
  return true;
}

import type { BackupFile } from '../live/backup.ts';
import { INCOMPLETE_STOCK_BACKUP } from '../machine-worker/stockBackup.ts';

/** Every refusal of an incomplete backup uses the 440.20 path's own words: one text, no new one. */
export const INCOMPLETE_BACKUP = INCOMPLETE_STOCK_BACKUP;

/**
 * No update writes until the backup stored for it holds every setting of this board on this connection. The
 * updater calls it for every start (the workspace tab and the open page alike) after storing the backup and before
 * the worker is asked to begin; the open page's checklist calls it for its own backup. A board found in its
 * bootloader has no settings to read (null): the flasher keeps its raw EEPROM and firmware instead. Anywhere else,
 * null means the settings could not be read, and that is refused too.
 */
export function requireCompleteBackup(file: BackupFile | null, bootloader: boolean): void {
  if (bootloader && file === null) return;
  if (file === null || file.unanswered.length > 0) throw new Error(INCOMPLETE_BACKUP);
}

import { settingsSchemaFor } from '@synthetos/schema';

export const INCOMPLETE_STOCK_BACKUP = 'Some settings did not answer. Reconnect and complete the backup before updating.';

/** The 440.20 table matches pinned 440.21. A group can answer but omit
 * members. The old EEPROM may be reset before we can ever read them again. */
export function completeStockBackup(values: Readonly<Record<string, number | string>> | null): boolean {
  if (!values) return false;
  for (const { token, persist } of settingsSchemaFor('tinyg-440').table.tokens.values()) {
    if (persist && !Object.hasOwn(values, token)) return false;
  }
  return true;
}

export function stockBackupMissing(fb: number | null, backup: {
  settingsBackup: 'saved' | 'unreadable'; baseline: Readonly<Record<string, number | string>> | null;
}): boolean {
  return fb === 440.20 && (backup.settingsBackup !== 'saved' || !completeStockBackup(backup.baseline));
}

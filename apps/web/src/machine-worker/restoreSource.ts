import { BACKUPS_DB, recordId, type PendingRestore, type SettingsBackupRecord } from '../firmware/backupRecords.ts';

type Tokens = PendingRestore['baseline'];
export function sameTokens(a: Tokens, b: Tokens): boolean {
  return Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => Object.hasOwn(b, k) && b[k] === v);
}

/** Old obligations had no source build. Only the exact local before-update
 * record can establish it. An import or a similar set of keys proves nothing. */
export function legacySource(p: PendingRestore, record?: SettingsBackupRecord): number | null {
  if (record?.trigger !== 'before-update' || record.id !== p.backupId ||
      record.id !== recordId('settings', p.boardId, record.takenAt) || record.boardId !== p.boardId ||
      record.dialect !== 'tinyg-440' || p.unit !== 1) return null;
  const { file } = record;
  if (file.board.id !== p.boardId || file.board.dialect !== record.dialect || file.board.fb !== record.fb ||
      file.takenAt !== record.takenAt || file.units?.unit !== p.unit || !sameTokens(file.tokens, p.baseline)) return null;
  return record.fb;
}

export async function recordedSource(p: PendingRestore): Promise<number | null> {
  if (Object.hasOwn(p, 'sourceFb')) return p.sourceFb ?? null;
  try {
    return legacySource(p, await originalBackup(p.backupId));
  } catch { return null; }
}

// A missing repository is not evidence. Read one key without creating a store.
function originalBackup(id: string): Promise<SettingsBackupRecord | undefined> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(BACKUPS_DB, 1);
    open.onupgradeneeded = () => open.transaction?.abort();
    open.onerror = () => reject(open.error);
    open.onblocked = () => resolve(undefined);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const read = db.transaction('settings', 'readonly').objectStore('settings').get(id);
        read.onerror = () => reject(read.error);
        read.onsuccess = () => resolve(read.result as SettingsBackupRecord | undefined);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

export const BACKUP_FORMAT = 'synthetos-run-settings-backup';
export const BACKUP_FORMAT_VERSION = 1;

export interface BackupFile {
  readonly format: typeof BACKUP_FORMAT;
  readonly version: typeof BACKUP_FORMAT_VERSION;
  readonly takenAt: string;
  readonly reason: 'manual';
  readonly board: {
    readonly id: string | null;
    readonly dialect: string;
    readonly fb: number | null;
    readonly fv: number | null;
    readonly hp: number | string | null;
    readonly hv: number | string | null;
    readonly fbs: string | null;
  };
  readonly units: { readonly unit: number | null; readonly label: 'mm' | 'in' | 'unknown'; readonly g21Sent: false; readonly note: string };
  readonly method: string;
  /** Each group's answer exactly as the board sent it. */
  readonly groups: Readonly<Record<string, unknown>>;
  /** The same values flattened to token names (`xvm`, `1ma`, ...). */
  readonly tokens: Readonly<Record<string, number | string>>;
  readonly unanswered: readonly { readonly token: string; readonly reason: string }[];
}

export type BackupTrigger = 'manual' | 'before-apply' | 'before-update' | 'import';

export interface SettingsBackupRecord {
  readonly id: string;
  readonly boardId: string | null;
  readonly dialect: string;
  readonly fb: number | null;
  readonly fv: number | null;
  readonly takenAt: string;
  readonly trigger: BackupTrigger;
  readonly file: BackupFile;
}

export const BACKUPS_DB = 'run-backups';

/** A record id from the board, the time and a kind: stable and sortable. */
export function recordId(kind: 'settings' | 'firmware', boardId: string | null, takenAt: string): string {
  return `${kind}/${boardId ?? 'no-board-id'}/${takenAt}`;
}

/** An update whose settings check is not finished (SAFETY §4.8 flashRestorePending). */
export interface PendingRestore {
  readonly sourceFb?: number | null;
  readonly sha256?: string;
  readonly boardId: string;
  readonly baseline: Readonly<Record<string, number | string>>;
  readonly backupId: string;
  readonly at: string;
  /** The board's units when the baseline was read (1 = mm). Absent in records from before this field: unknown. */
  readonly unit?: number | null;
}

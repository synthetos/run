/**
 * Settings backups from the page side (live/mount.ts): the manual "Back up settings", the automatic
 * backup before an apply, and the one the firmware update takes. Every read goes through the worker's
 * allowlisted `read`; nothing here writes to the board.
 */
import type { BackupStatus } from '../workspace/model.ts';
import { backupFileName, type BackupDeps, type BackupFile, type BackupProgress } from './backup.ts';
import type { LiveContext } from './liveState.ts';
import { TIMERS } from './liveWorkerCalls.ts';
import { downloadTranscript } from './transcriptDownload.ts';

type BackupParts = Pick<LiveContext, 'backup' | 'read' | 'readout' | 'state' | 'store' | 'publish'>;

/** The deps one backup run takes, reporting progress to `onProgress`. */
export function backupDeps(read: LiveContext['read'], onProgress: (p: BackupProgress) => void): BackupDeps {
  return { read, now: () => new Date(), ...TIMERS, onProgress };
}

function setBackup(ctx: BackupParts, status: BackupStatus): void {
  ctx.state.backup = status;
  ctx.publish();
}

/** Board view: "Back up settings", one allowlisted GET at a time (live/backup.ts). */
export async function runManualBackup(ctx: BackupParts): Promise<void> {
  if (ctx.backup.running) return;
  if (ctx.readout.phase.kind === 'reading') {
    // The Board's settings read owns the read path right now; say so rather than do nothing.
    setBackup(ctx, { kind: 'failed', message: "the board's settings are still being read; try again when that finishes" });
    return;
  }
  setBackup(ctx, { kind: 'reading', done: 0, of: 1, token: '' });
  try {
    const file = await ctx.backup.run(backupDeps(ctx.read, (p) => setBackup(ctx, { kind: 'reading', ...p })));
    const name = backupFileName(file.board.id, new Date(file.takenAt));
    downloadTranscript(document, `${JSON.stringify(file, null, 2)}\n`, name, 'application/json');
    await ctx.state.firmwareHub?.record(file, 'manual').catch(() => undefined);
    ctx.state.backup = { kind: 'saved', name, answered: Object.keys(file.groups).length, unanswered: file.unanswered.length };
  } catch (e) {
    ctx.state.backup = { kind: 'failed', message: e instanceof Error ? e.message : String(e) };
  }
  ctx.publish();
}

/** The backup the firmware update takes first; its progress shows on the Board view like a manual one. */
export async function runFirmwareBackup(ctx: BackupParts): Promise<BackupFile> {
  const file = await ctx.backup.run(backupDeps(ctx.read, (p) => setBackup(ctx, { kind: 'reading', ...p })));
  ctx.state.backup = { kind: 'idle' };
  return file;
}

/** Keeps the automatic backup before an apply on this computer, lists it, and offers it as a download. */
export async function saveBackupBeforeApply(ctx: Pick<LiveContext, 'state' | 'store'>, file: BackupFile): Promise<string> {
  const name = backupFileName(file.board.id, new Date(file.takenAt)).replace(/\.json$/, `-before-write-${file.takenAt.slice(11, 19).replace(/:/g, '')}.json`);
  // Kept on this computer (device-safety) and offered as a download: the revert source and the user's copy.
  await ctx.store.set(`settings-backup/${file.board.dialect}/${file.board.id ?? 'no-board-id'}/${file.takenAt}`, file).catch(() => undefined);
  // The Backups tab: every automatic backup before an apply is listed with its trigger.
  await ctx.state.firmwareHub?.record(file, 'before-apply').catch(() => undefined);
  downloadTranscript(document, `${JSON.stringify(file, null, 2)}\n`, name, 'application/json');
  return name;
}

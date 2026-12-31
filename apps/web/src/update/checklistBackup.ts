import type { SnapshotMessage } from '../machine-worker/rpc.ts';

/**
 * The open page's checklist takes its own settings backup unless the board is in its bootloader (no settings to
 * read). The same rule locks C6 box 7 until that backup is downloaded, so box 7 never opens while it is missing.
 */
export function checklistTakesBackup(message: SnapshotMessage | null): boolean {
  return message?.flash?.bootloader === undefined;
}

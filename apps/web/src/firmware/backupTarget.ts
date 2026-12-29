import type { SnapshotMessage } from '../machine-worker/rpc.ts';

// A deliberately selected file can belong to another board. The destination
// of that selection must not change during the asynchronous repository read.
export function backupTarget(message: SnapshotMessage | null): string {
  const s = message?.snapshot;
  return JSON.stringify([s?.epoch, s?.identity?.id, s?.identity?.fb, s?.identity?.fbs]);
}

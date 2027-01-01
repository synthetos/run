/** A Pause while a change goes to the board (a zero, an offset, a typed line): what it changed is known only by its read-back. */
import type { SnapshotMessage } from '../machine-worker/rpc.ts';

/** The line went out or may have, and no read-back has shown yet what it did. */
export function changeOut(s: SnapshotMessage['snapshot'] | null): boolean {
  const op = s?.motion?.op;
  return op === 'change' || op === 'typed' || s?.notices.change?.kind === 'pending';
}

/** For the strip (StopBarView); absent when there was none. */
export const changeFlag = (out: boolean): { readonly changeOut?: true } => out ? { changeOut: true } : {};

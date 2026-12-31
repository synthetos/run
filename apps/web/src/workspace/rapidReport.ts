import type { SnapshotMessage } from '../machine-worker/rpc.ts';

// fl is coalesced. A rapid from a previous line says nothing about this move.
export function reportedRapid(s: SnapshotMessage['snapshot'] | null | undefined): boolean {
  const job = s?.job;
  const move = job?.feedLimit?.move;
  return job?.phase === 'running' && move?.k === 2 && move.n !== null && move.n > 0 &&
    move.n === job.executing?.n && move.n === s?.live.line && !s.overlays.includes('LOST');
}

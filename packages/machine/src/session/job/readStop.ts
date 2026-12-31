/** Asks where the job stopped at a tool change (stopPosition.ts). Until the board says it, only Stop job is offered. */
import type { SessionState } from '../types.ts';
import type { JobLayerTx } from './contract.ts';
import { JOB_LIMITS } from './limits.ts';
import { queue } from './shared.ts';

/** Call it only once `M5` and `M9` are answered. */
export function readStopPosition(t: JobLayerTx): void {
  if (!pending(t.s) && t.s.overlays.length === 0) queue(t, { token: 'mpo', purpose: 'request', stopPosition: true });
  // An answer can be lost, and with it the whole queue: look again.
  t.arm('job', JOB_LIMITS.drainPollMs);
}

function pending(s: SessionState): boolean {
  return s.queue.some((q) => q.stopPosition) || s.writing?.stopPosition === true || s.expected.some((e) => !e.late && e.stopPosition);
}

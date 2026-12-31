/** Asks where the job stopped at a tool change (stopPosition.ts). Until the board says it, only Stop job is offered. */
import { modeReads } from '../modes.ts';
import { readAgain } from '../readAgain.ts';
import { stopUnread } from '../stopPosition.ts';
import type { JobState, SessionState } from '../types.ts';
import type { JobLayerTx } from './contract.ts';
import { JOB_LIMITS } from './limits.ts';

/** Call it only once `M5` and `M9` are answered. */
export function readStopPosition(t: JobLayerTx): void {
  if (!pending(t.s) && t.s.overlays.length === 0) {
    const tc = t.s.job?.toolChange;
    // The reads before M5 can be lost too, and a return needs what they said.
    const modes = tc?.units === undefined || tc.dist === undefined ? modeReads(t.s, 'toolChange') : [];
    t.set({ queue: [...t.s.queue, ...readAgain(t.s, [...modes, { token: 'mpo', purpose: 'request', stopPosition: true }])] });
  }
  // An answer can be lost, and with it the whole queue: look again.
  t.arm('job', JOB_LIMITS.drainPollMs);
}

/** The `job` timer at a tool change. Before the card it is armed only once `M5` and `M9` are answered. */
export function lookAgainAtChange(t: JobLayerTx, j: JobState): void {
  if (stopUnread(j)) readStopPosition(t);
  else if (j.phase === 'toolChange') readJogEndAgain(t);
}

/** A jog at the tool change ended, and the read of where was refused or lost: jobOffsets.ts asks once more. */
function readJogEndAgain(t: JobLayerTx): void {
  const { live, overlays, motion } = t.s;
  if (motion !== null || (live.awaitingAxes !== 'requested' && live.awaitingAxes !== 'retry')) return;
  if (live.awaitingAxes === 'retry' && overlays.length === 0) t.set({ live: { ...live, awaitingAxes: 'read' } });
  else t.arm('job', JOB_LIMITS.drainPollMs);
}

function pending(s: SessionState): boolean {
  return s.queue.some((q) => q.stopPosition) || s.writing?.stopPosition === true || s.expected.some((e) => !e.late && e.stopPosition);
}

/**
 * The board was silent and answers again. It may have restarted in between, with its start-up line lost (RS-7): its
 * count then began again at 0, and no later line says so. So its running time is read once, before anything starts:
 * a press waits for it like for the connection's own reads (connectionReads.ts), and a stop never does. What a refused
 * read means is in restartedInSilence (positionCount.ts).
 *
 * Pure functions over the reducer's transition.
 */
import { RT_PROBE_LINE } from './reports.ts';
import type { PendingRead, SessionState } from './types.ts';

interface SilenceTx {
  s: SessionState;
  set(patch: Partial<SessionState>): void;
}

const isLook = ({ purpose, token }: PendingRead): boolean => purpose === 'liveness' && token === 'rt';

/**
 * A line came in while the link counted as silent. A board without a running time cannot be asked, and identifying one
 * reads it anyway.
 */
export function silenceEnded(t: SilenceTx): void {
  const { positionCount, ready, rtLeaves } = t.s;
  if (ready && positionCount.up !== undefined && rtLeaves.includes('up')) t.set({ positionCount: { ...positionCount, look: true } });
}

/** After each line of the board: the read that is still due is asked for, also when a stop dropped it or its answer was lost. */
export function lookAgain(t: SilenceTx): void {
  const { positionCount, queue, writing, expected, overlays } = t.s;
  if (positionCount.look === undefined ||overlays.includes('FAULT')) return;
  const asked = queue.some(isLook) || (writing !== null && isLook(writing)) || expected.some((e) => !e.late && isLook(e));
  if (!asked) t.set({ queue: [...queue, { token: 'rt', purpose: 'liveness', line: RT_PROBE_LINE }] });
}

/** True when `line` is the read this session is writing now: the write gate takes it on no other occasion. */
export function lookWritableIn(state: SessionState, line: string): boolean {
  return line === RT_PROBE_LINE && state.writing !== null && isLook(state.writing);
}

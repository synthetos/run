import { patchJob } from '../jobState.ts';
import type { Expected, JobState, PendingRead, SessionState } from '../types.ts';
import type { JobLayerTx } from './contract.ts';
import { writeRealtime } from './shared.ts';

export interface JobHold {
  /** When the current pause was asked for (Pause, or a refused line). */
  readonly pauseAt: number | null;
  readonly repeatOn?: { readonly entry: Expected; readonly epoch: number } | null;
}

// A control poll can overtake several buffered job lines. Match the actual entry,
// never just its line number, which can be reused by the next job.
export function owedMove(s: SessionState, j: JobState) {
  const entry = s.expected.find(e => e.purpose === 'job' && !e.late && j.lines[e.index!]?.motion != null);
  return entry ? { entry, epoch: s.epoch } : null;
}

export function answerHold(t: JobLayerTx, j: JobState, entry: PendingRead, status: number): void {
  const owed = j.repeatOn;
  if (!owed || (status === 0 && owed.entry !== entry)) return;
  patchJob(t, { repeatOn: null });
  if (status !== 0 || owed.epoch !== t.s.epoch) return;
  if (j.stopping) {
    if (t.s.motion?.phase === 'hold') writeRealtime(t, 'feedhold', 'stopJob');
  } else if (j.phase === 'pausing') writeRealtime(t, 'feedhold', 'feedhold');
}

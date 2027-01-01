import { patchJob } from '../jobState.ts';
import { requestPoll } from '../motion.ts';
import type { JobState, PendingRead, SessionState } from '../types.ts';
import type { JobLayerTx } from './contract.ts';
import { JOB_LIMITS } from './limits.ts';
import { writeRealtime } from './shared.ts';

/**
 * A Pause pressed while the job was preparing: its `!` met an idle board and held nothing. Once the line mode is set
 * the job goes to its hold instead of its first line. The wait for the hold counts from here.
 */
export function holdBeforeFirstLine(t: JobLayerTx, at: number): void {
  patchJob(t, { phase: 'pausing', confirmed: 0, pauseAt: at, repeatOn: null });
  requestPoll(t);
  t.arm('job', JOB_LIMITS.drainPollMs);
}

/**
 * A Pause pressed on the way back after a tool change (`resumeSteps`). At rest between two of its lines `!` holds
 * nothing, so the line that still waits is taken back: neither a move nor the spindle starts. A line already written
 * is let finish. `resumeSteps` keeps what is left, and Resume goes on with it (resume.ts).
 */
export function takeBackStep(t: JobLayerTx): void {
  t.set({ queue: t.s.queue.filter((q) => !(q.purpose === 'motion' && q.intent === 'resume')) });
}

/**
 * A line of the way back was answered after the Pause. Its `!` may have come before the board had read the line, and is
 * dropped then: once more, now that the line is there.
 */
export function stepAnsweredInPause(t: JobLayerTx, j: JobState): void {
  if (j.phase === 'pausing') writeRealtime(t, 'feedhold', 'feedhold');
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

import { w12 } from '@synthetos/safety';
import { restingStat } from './resting.ts';
import type { SessionState } from './types.ts';

type Update = { s: SessionState; set(patch: Partial<SessionState>): void };
export const unanswered = 'The machine did not answer a command. Press Stop job, then acknowledge the fault.';

export function needsStopJob(state: SessionState): boolean {
  return state.expected.some(e => e.stopBarrier);
}

export function stopText(state: SessionState, text: string): string {
  return text === unanswered && !needsStopJob(state)
    ? 'The machine did not answer a command. Acknowledge the fault.'
    : text;
}

export function stopNotices(state: SessionState): SessionState['notices'] {
  const { notices } = state;
  if (notices.motion?.text !== unanswered) return notices;
  return { ...notices, motion: { ...notices.motion, text: stopText(state, unanswered) } };
}

export function clearStopNotice(t: Update): void {
  if (t.s.fault?.cause === 'stopNotConfirmed') {
    if (t.s.job?.message === unanswered) {
      t.set({ job: { ...t.s.job, message: 'The job ended. The machine did not answer a command.' } });
    }
    const { motion: _oldMotion, ...remaining } = t.s.notices;
    t.set({ notices: remaining });
  }
}

// Display evidence only. Never use a push to authorize a flush or another move.
// EN can omit stat when deceleration ends with just hold 6 and velocity 0.
export function noteStopReport(t: Update, sr: Readonly<Record<string, unknown>>): void {
  const { motion, dialect } = t.s;
  if (motion?.phase !== 'hold' || !dialect) return;
  const { hold, vel, stat } = sr;
  if (hold === undefined && vel === undefined && stat === undefined) return;
  const stopped = vel === 0 && typeof hold === 'number' &&
    (dialect.hold[hold] === 'HOLD' || (hold === 0 && typeof stat === 'number' && restingStat(dialect, stat, hold)));
  t.set({ motion: { ...motion, stoppedReport: stopped } });
}

export function confirmedStopNotice(t: Update, at: number): void {
  const fault = t.s.fault;
  if (fault?.detail !== w12()) return;
  t.set({ fault: { ...fault, detail: unanswered },
    notices: { ...t.s.notices, motion: { kind: 'failed', text: unanswered, at } } });
}

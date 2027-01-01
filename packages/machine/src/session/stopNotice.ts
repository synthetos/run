import { w12 } from '@synthetos/safety';
import type { SessionState } from './types.ts';

type Update = { s: SessionState; set(patch: Partial<SessionState>): void };
const missingAnswer = 'The machine did not answer a command.';
export const unanswered = missingAnswer + ' Press Stop job, then acknowledge the fault.';

export function needsFlush(s: SessionState): boolean {
  return s.unflushedLossEpoch === s.epoch || s.expected.some(e => e.stopBarrier);
}

export function ackStage(state: SessionState): 'closing' | 'verify' | 'stop' | 'ready' {
  // Pause leaves a lost move held indefinitely. Only Stop job starts its flush.
  if (state.motion?.phase === 'held' && state.motion.lostAnswer) return 'stop';
  if (state.motion !== null || state.job?.stopping) return 'closing';
  if (state.ackVerify !== null) return 'verify';
  return needsFlush(state) ? 'stop' : 'ready';
}

// Under both overlays another press can only send !, so it cannot clear a missing-answer barrier.
export function stopRemedy(state: SessionState): string {
  return state.overlays.includes('ORPHANED_MOTION') && state.fault?.cause === 'stopNotConfirmed'
    ? 'Check the machine is stopped, then disconnect and connect again.'
    : 'Press Stop job, then acknowledge the fault.';
}

export function stopText(state: SessionState, text: string): string {
  if (text !== unanswered) return text;
  if (state.fault?.detail === w12()) return state.fault.detail;
  const stage = ackStage(state);
  if (stage === 'stop') return missingAnswer + ' ' + stopRemedy(state);
  return stage === 'ready' ? missingAnswer + ' Acknowledge the fault.' : missingAnswer;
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

// A later sign of travel or a failed liveness check invalidates the
// display evidence. Never use this notice to authorize a flush or a move.
export function invalidateStop(t: Update): void {
  const fault = t.s.fault;
  if (fault?.detail !== unanswered) return;
  setStopNotice(t, w12(), fault.at);
}

export function confirmedStopNotice(t: Update, at: number): void {
  if (t.s.fault?.detail === w12()) setStopNotice(t, unanswered, at);
}

function setStopNotice(t: Update, detail: string, at: number): void {
  if (t.s.notices.motion?.outputWarning) {
    t.set({ fault: { ...t.s.fault!, detail } });
    return;
  }
  t.set({ fault: { ...t.s.fault!, detail },
    notices: { ...t.s.notices, motion: { kind: 'failed', text: detail, at } } });
}

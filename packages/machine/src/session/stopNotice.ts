import { w12 } from '@synthetos/safety';
import type { SessionState } from './types.ts';

type Update = { s: SessionState; set(patch: Partial<SessionState>): void };
export const unanswered = 'The machine did not answer a command. Press Stop job, then acknowledge the fault.';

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
  t.set({ fault: { ...t.s.fault!, detail },
    notices: { ...t.s.notices, motion: { kind: 'failed', text: detail, at } } });
}

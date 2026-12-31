import { w12 } from '@synthetos/safety';
import { restingStat } from './resting.ts';
import type { SessionState } from './types.ts';

type Update = { s: SessionState; set(patch: Partial<SessionState>): void };
export const unanswered = 'The machine did not answer a command. Press Stop job, then acknowledge the fault.';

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

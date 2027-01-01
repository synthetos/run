/** A full stop's own M5 or M9 that was refused, or got no answer (SAFETY §4.4): the spindle or coolant may still be on. */
import { stopUnconfirmed } from '../jobState.ts';
import { OUTPUTS_MAY_BE_ON } from '../outputsDropped.ts';
import type { PendingRead } from '../types.ts';
import type { MotionTx } from './contract.ts';
import { message, setMotion } from './effects.ts';

/** Says so at once, while the rest of the stop still goes out. Other lines than the stop's M5 and M9 change nothing. */
export function stopLineFailed(t: MotionTx, { intent, line }: PendingRead, at: number): void {
  if (intent !== 'stopJob' || (line !== 'M5' && line !== 'M9')) return;
  setMotion(t, { outputsUnconfirmed: true });
  t.set({ notices: { ...t.s.notices, adviseEstop: true } });
  message(t, 'failed', OUTPUTS_MAY_BE_ON, at);
  stopUnconfirmed(t);
}

/** The M5 or M9 of a Spindle off with no stop around it got no answer: the same is not known, and it says the same. */
export function offLineMissed(t: MotionTx, { intent }: PendingRead, at: number): void {
  if (intent !== 'spindleOffNow') return;
  t.set({ notices: { ...t.s.notices, adviseEstop: true, motion: { kind: 'failed', text: OUTPUTS_MAY_BE_ON, at, outputsPending: true } } });
}

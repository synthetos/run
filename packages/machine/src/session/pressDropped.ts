/**
 * Who owns a dropped line. The queue is emptied in one place (reducers/dropQueue.ts); this tells every owner, so each
 * press ends there, takes back what it had set in advance, and is never called done.
 */
import { onAlarmRestoreMissed } from './alarmRestore.ts';
import { onMotionDropped, type MotionTx } from './motion.ts';
import type { PendingRead } from './types.ts';

/** `dropped`: lines never written. `missed`: the written line whose answer never came, which is why. */
export function onPressDropped(t: MotionTx, dropped: readonly PendingRead[], missed: PendingRead, at: number): void {
  if ([missed, ...dropped].some((q) => q.intent === 'alarmRestore')) onAlarmRestoreMissed(t);
  onMotionDropped(t, dropped, missed, at);
}

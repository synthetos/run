/**
 * Who owns a dropped line. The queue is emptied in one place (reducers/dropQueue.ts); this tells every owner, so each
 * press ends there, takes back what it had set in advance, and is never called done.
 */
import { onAlarmRestoreMissed } from './alarmRestore.ts';
import { onJobDropped } from './job/dropped.ts';
import { onMotionDropped, type MotionTx } from './motion.ts';
import { message } from './motion/effects.ts';
import { takeBackOutputs } from './outputsDropped.ts';
import { TYPED_TEXT } from './typedNotice.ts';
import type { PendingRead } from './types.ts';

/** `dropped`: lines never written. `missed`: the written line whose answer never came, which is why. */
export function onPressDropped(t: MotionTx, dropped: readonly PendingRead[], missed: PendingRead, at: number): void {
  if ([missed, ...dropped].some((q) => q.intent === 'alarmRestore')) onAlarmRestoreMissed(t);
  if (takeBackOutputs(t, dropped)) message(t, 'refused', TYPED_TEXT.noAnswer, at);
  onJobDropped(t, dropped, missed, at);
  onMotionDropped(t, dropped, missed, at);
}

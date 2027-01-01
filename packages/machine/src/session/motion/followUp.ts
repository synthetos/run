import { onLiftRead } from '../stopLift/sequence.ts';
import type { FollowUp } from '../types.ts';
import { type MotionTx } from './contract.ts';
import { complete } from './endings.ts';
import { onPositionRead } from './homing.ts';

/** A read that asked for more to be done was answered. */
export function onFollowUp(t: MotionTx, then: Exclude<FollowUp, 'typedCheck'>, at: number): void {
  if (then !== 'lift') return onPositionRead(t, then, at);
  if (t.s.motion?.phase === 'lift' && onLiftRead(t, at)) complete(t, at);
}

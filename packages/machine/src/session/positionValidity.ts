import { motionLineKind, type MotionLineKind } from './motionLines.ts';
import type { PendingRead, SessionEffect, SessionEvent, SessionState, Transition } from './types.ts';

// Only known non-position writes are exempt. Typed moves do not all have a grammar shape.
const unchanged = new Set<MotionLineKind>(['units', 'restore', 'spindle', 'spindleOff', 'coolant', 'coolantOff', 'clear', 'jobModes']);
function changesPosition(line: string): boolean {
  const shape = motionLineKind(line);
  return shape === undefined || !unchanged.has(shape);
}

function queued(read: PendingRead): boolean {
  if (read.purpose === 'job') return true;
  return (read.purpose === 'motion' || read.purpose === 'probeZ') && read.line !== undefined && changesPosition(read.line);
}

function issued(effect: SessionEffect): boolean {
  return effect.kind === 'writeLine' &&
    (effect.intent === 'jobLine' || (effect.motion !== undefined && changesPosition(effect.line)));
}

/** A reply can arrive between enqueue and dispatch. Invalidate at both boundaries,
 * including every streamed job line, without treating reads and output controls as moves. */
export function invalidatesPosition(before: SessionState, after: SessionState, effects: readonly SessionEffect[], reset: boolean): boolean {
  if (reset || before.epoch !== after.epoch || after.base === 'ALARM') return true;
  if (after.overlays.some(o => o === 'STALE' || o === 'LOST' || o === 'FAULT')) return true;
  return effects.some(issued) || (before.queue !== after.queue && after.queue.some(queued));
}

// A typed move's initial check may time out or be declined without sending any motion.
function startsMotion(before: SessionState, after: SessionState): boolean {
  if (after.motion?.op === 'typed') return before.motion?.phase === 'check' && after.motion.typed?.sent === true;
  return before.base !== after.base && ['JOGGING', 'HOMING', 'RUNNING'].includes(after.base);
}

/** Only the workspace issues motion. Keep its grammar out of the firmware-only reducer. */
export function withPositionValidity(before: SessionState, event: SessionEvent, result: Transition): Transition {
  const { state, effects } = result;
  const reset = event.type === 'inbound' && event.epoch === state.epoch && event.event.kind === 'Banner';
  if (!startsMotion(before, state) && !invalidatesPosition(before, state, effects, reset)) return result;
  // Streaming retires planning evidence, not the displayed position or its timestamp.
  const { xyzAt: _old, pairedAxes: _pair, ...live } = state.live;
  if (state.base !== 'RUNNING' && !effects.some(e => e.kind === 'writeLine' && e.intent === 'jobLine')) delete live.posAt;
  return { state: Object.freeze({ ...state, live: Object.freeze(live) }), effects };
}

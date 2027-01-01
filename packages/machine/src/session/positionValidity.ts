import { motionLineKind, type MotionLineKind } from './motionLines.ts';
import type { PendingRead, SessionEffect, SessionEvent, SessionState, Transition } from './types.ts';

// Only known non-position writes are exempt. Typed moves do not all have a grammar shape.
const unchanged = new Set<MotionLineKind>(['units', 'restore', 'spindle', 'spindleOff', 'coolant', 'coolantOff', 'clear', 'jobModes']);
function changesPosition(line: string): boolean {
  const shape = motionLineKind(line);
  return shape === undefined || !unchanged.has(shape);
}

function queued(read: PendingRead): boolean {
  // Streamed job lines go straight to the transport and are checked by issued().
  return (read.purpose === 'motion' || read.purpose === 'probeZ') && read.line !== undefined && changesPosition(read.line);
}

function issued(effect: SessionEffect): boolean {
  return effect.kind === 'writeLine' &&
    (effect.intent === 'jobLine' || (effect.motion !== undefined && changesPosition(effect.line)));
}

/** A reply can arrive between enqueue and dispatch. Invalidate at both boundaries,
 * including every streamed job line, without treating reads and output controls as moves. */
export function invalidatesPosition(before: SessionState, after: SessionState, effects: readonly SessionEffect[], reset: boolean): boolean {
  if (interrupted(before, after, reset) || needsFinalPosition(before, after)) return true;
  return effects.some(issued) || (before.queue !== after.queue && after.queue.some(queued));
}

// No final status can prove that a filtered coordinate was not lost during a job.
function needsFinalPosition(before: SessionState, after: SessionState): boolean {
  if (before.base === after.base || !after.base.startsWith('IDLE_')) return false;
  return ['RUNNING', 'STOPPING_JOB', 'HOMING', 'ALARM'].includes(before.base) ||
    (before.base === 'JOGGING' && after.probeZ.step === 'result' && before.probeZ.step !== 'result');
}

function interrupted(before: SessionState, after: SessionState, reset: boolean): boolean {
  if (reset || before.epoch !== after.epoch || after.base === 'ALARM') return true;
  return after.overlays.some(o => o === 'STALE' || o === 'LOST' || o === 'FAULT');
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
  const started = startsMotion(before, state);
  if (!started && !invalidatesPosition(before, state, effects, reset)) return verifiedPosition(result);
  const { xyzAt: _old, awaitingAxes: pending, ...sample } = state.live;
  // After an interruption even axes omitted from a jog cannot be assumed
  // unchanged. Retain an outstanding read, but never replay a timed-out GET.
  const awaiting = interrupted(before, state, reset)
    ? (Array.isArray(pending) || (pending === undefined && state.base.startsWith('IDLE_')) ? 'read' as const : pending === 'requested' ? 'retry' as const : pending)
    : pendingAxes(state);
  if (started) Object.assign(sample, { pushedInMotion: false, lastRestAt: sample.lastRxAt });
  const live = awaiting === undefined ? sample : { ...sample, awaitingAxes: awaiting };
  return { state: Object.freeze({ ...state, live: Object.freeze(live) }), effects };
}

// Only a jog gives us a complete list of axes that could have changed.
function pendingAxes(state: SessionState) {
  const jog = state.motion?.jog;
  // A hold jog can start without XYZ. Its filtered report cannot establish
  // an unrelated axis that was already missing before the jog.
  if (!jog || typeof state.live.awaitingAxes === 'string' || state.live.xyzAt === undefined && state.live.awaitingAxes === undefined) return state.live.awaitingAxes === 'requested' ? 'requested' as const : 'read' as const;
  return (['x', 'y', 'z', 'a'] as const).filter(axis => jog.axes[axis] !== undefined);
}

function verifiedPosition(result: Transition): Transition {
  const { state, effects } = result;
  if (!state.live.positionWarning || state.live.xyzAt === undefined) return result;
  const { positionWarning: _warning, ...live } = state.live;
  return { state: Object.freeze({ ...state, live: Object.freeze(live) }), effects };
}

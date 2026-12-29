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

// An intermediate XYZ does not prove where the machine stopped. A job may already
// have delivered its final filtered report while outputs were being turned off.
function needsFinalPosition(before: SessionState, after: SessionState): boolean {
  if (before.base === after.base || !['IDLE_HOMED', 'IDLE_UNHOMED', 'CONNECTED_UNKNOWN'].includes(after.base)) return false;
  if (before.base === 'HOMING') return true;
  if (before.base === 'JOGGING') return after.probeZ.outcome?.kind === 'noContact' && before.probeZ !== after.probeZ;
  if (before.base !== 'RUNNING' && before.base !== 'STOPPING_JOB') return false;
  const { xyzAt, jobRestAt, vel, machineClass } = after.live;
  return xyzAt === undefined || xyzAt !== jobRestAt || vel !== 0 || (machineClass !== 'end' && machineClass !== 'idle');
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
  if (!startsMotion(before, state) && !invalidatesPosition(before, state, effects, reset)) return result;
  const { xyzAt: _old, jobRestAt: _end, awaitingAxes: _pending, ...sample } = state.live;
  const streaming = state.base === 'RUNNING' || before.base === 'RUNNING' || effects.some(e => e.kind === 'writeLine' && e.intent === 'jobLine');
  const awaiting = interrupted(before, state, reset) ? undefined : pendingAxes(state, streaming);
  const live = awaiting === undefined ? sample : { ...sample, awaitingAxes: awaiting };
  return { state: Object.freeze({ ...state, live: Object.freeze(live) }), effects };
}

// A complete baseline survives a filtered move, never a broken observation stream.
function pendingAxes(state: SessionState, streaming: boolean) {
  if (state.live.xyzAt === undefined && state.live.awaitingAxes === undefined) return undefined;
  const jog = state.motion?.jog;
  if (jog) return (['x', 'y', 'z'] as const).filter(axis => jog.axes[axis] !== undefined);
  return streaming ? 'job' as const : undefined;
}

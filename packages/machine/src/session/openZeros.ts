/**
 * The saved work zeros that stand somewhere else since a restart or a position in doubt: they keep their numbers, and
 * stay open by system and axis until each is set again. A homing by switches closes those that were set while their
 * axis was homed, and no other.
 *
 * Pure.
 */
import type { ByZero, OpenZeros, ZeroAxis, ZeroRecord } from './liveState.ts';

/** A is asked for only by a file that moves it. */
export const ZERO_AXES: readonly ZeroAxis[] = Object.freeze(['x', 'y', 'z', 'a']);
/** G54 to G59. */
export const SYSTEMS: readonly number[] = Object.freeze([1, 2, 3, 4, 5, 6]);

/** Each zero as `change` leaves it; undefined: nothing is kept for it. */
export function mapped<T>(zeros: ByZero<T>, change: (now: T | undefined, axis: ZeroAxis, system: number) => T | undefined): ByZero<T> {
  const out: Record<number, Partial<Record<ZeroAxis, T>>> = {};
  for (const system of SYSTEMS) {
    const kept: Partial<Record<ZeroAxis, T>> = {};
    for (const axis of ZERO_AXES) {
      const value = change(zeros[system]?.[axis], axis, system);
      if (value !== undefined) kept[axis] = value;
    }
    if (Object.keys(kept).length > 0) out[system] = kept;
  }
  return out;
}

/** These axes are open in every system. A restart that is known stays the reason. */
export function opened(zeros: OpenZeros, axes: readonly string[], cause: 'restart' | 'doubt'): OpenZeros {
  return mapped(zeros, (now, axis) => (axes.includes(axis) && now !== 'restart' ? cause : now));
}

/** Nothing is kept for these axes of one system any more. */
export function cleared<T>(zeros: ByZero<T>, system: number, axes: readonly string[]): ByZero<T> {
  return mapped(zeros, (now, axis, of) => (of === system && axes.includes(axis) ? undefined : now));
}

/** These axes of one system, set while homed by their switches. */
export function marked(zeros: ByZero<true>, system: number, axes: readonly string[]): ByZero<true> {
  return mapped(zeros, (now, axis, of) => (of === system && axes.includes(axis) ? true : now));
}

/** What is left open once `axes` were homed by their switches. */
export function afterHoming(zeros: OpenZeros, switchZeros: ByZero<true>, axes: readonly string[]): OpenZeros {
  return mapped(zeros, (now, axis, system) => (axes.includes(axis) && switchZeros[system]?.[axis] === true ? undefined : now));
}

/** What stays set against the switches once `axes` were set by hand: an open zero does, homing can still bring it back. */
export function afterHand(switchZeros: ByZero<true>, zeros: OpenZeros, axes: readonly string[]): ByZero<true> {
  return mapped(switchZeros, (now, axis, system) => (axes.includes(axis) && zeros[system]?.[axis] === undefined ? undefined : now));
}

/**
 * What one page could not write, with what the store holds: a zero open in either is open, an axis inhibited in either
 * was inhibited, and the later look counts.
 */
export function mergedRecords(own: ZeroRecord, stored: ZeroRecord): ZeroRecord {
  const shifted = mapped(stored.shifted ?? {}, (now, axis, system) => own.shifted?.[system]?.[axis] ?? now);
  const inhibited = [...new Set([...(own.inhibited ?? []), ...(stored.inhibited ?? [])])];
  return {
    ...(Object.keys(shifted).length > 0 ? { shifted } : {}),
    ...(inhibited.length > 0 ? { inhibited } : {}),
    zeros: mapped(stored.zeros, (now, axis, system) => (now === 'restart' ? now : own.zeros[system]?.[axis] ?? now)),
    switchZeros: mapped(stored.switchZeros, (now, axis, system) => now && own.switchZeros[system]?.[axis]),
    frame: stored.frame.filter((axis) => own.frame.includes(axis)),
    look: own.look && !(stored.look && stored.look.at > own.look.at) ? own.look : stored.look,
  };
}

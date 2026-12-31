/**
 * The unit each axis group was printed in, for the jog's travel check (SAFETY §4.5b: "travel values read with their
 * units"). A job's prep reads and a typed move's check reads fetch the axis groups and then `unit` in one run of the
 * queue, with no line between them that can change the unit, so that `unit` is the one the groups were printed in.
 *
 * Without this the check of a file dropped the pair the homing had read, and the first jog on each axis was refused
 * (bench 201, 2026-12-31).
 */
import type { ReadValue, SessionState } from './types.ts';

const AXES = ['x', 'y', 'z', 'a'] as const;

interface ValuesTx {
  s: SessionState;
  set(patch: Partial<SessionState>): void;
}

/** The same for a typed move's check reads (typedMove.ts); every other `unit` read may be of another moment. */
export function pairTypedCheck(t: ValuesTx, token: string): void {
  if (token === 'unit' && t.s.motion?.op === 'typed' && t.s.motion.phase === 'check') pairAxisUnits(t);
}

/** `unit` of the same batch was just stored: note it on every axis group of that batch. */
export function pairAxisUnits(t: ValuesTx): void {
  const unit = t.s.values['unit'];
  if (unit?.status !== 0 || (unit.value !== 0 && unit.value !== 1)) return;
  const paired: Record<string, ReadValue> = {};
  for (const axis of AXES) {
    const group = t.s.values[axis];
    if (group?.status === 0 && group.travelUnit === undefined) paired[axis] = { ...group, travelUnit: unit.value };
  }
  t.set({ values: { ...t.s.values, ...paired } });
}

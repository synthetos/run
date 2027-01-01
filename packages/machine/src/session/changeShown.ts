/** A change whose line got no answer may not have reached the board: only its read-back can show that it did. */
import type { ChangeExpectation, ReadValue } from './readTypes.ts';

/** The board prints positions with three decimals (four in inches). */
const TOLERANCE = 0.001;

/** True when the read-back holds what the change asked for. `null`: no read can show it. */
export function changeShown(expected: ChangeExpectation | null, answers: Readonly<Record<string, ReadValue>>): boolean {
  if (expected === null || (expected.and !== undefined && !changeShown(expected.and, answers))) return false;
  const read = answers[expected.token]?.value;
  if (typeof read === 'number') return read === expected.value;
  const group = read as Readonly<Record<string, unknown>>;
  const axes = expected.axes ?? Object.keys(group);
  return axes.every((axis) => Math.abs(Number(group[axis]) - expected.value) <= TOLERANCE);
}

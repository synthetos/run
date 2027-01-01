/**
 * The spindle speed the board will command for a file's S word (bench 201, P1-6): a file asked for 16 000, the
 * board's own range ended at 2 000, and every page said 16 000. The board brings an S outside its range to the
 * nearest end. A fact for the rows that already name the speed; it decides nothing.
 */
import { machineFields } from '../advisorState.ts';
import type { LiveView } from '../model.ts';
import { num, spindleRange, spindleRanges, type SpindleRanges } from '../spindleReadout.ts';

/** The range of the direction the spindle turns in; null as for `fileSpeedRanges`. */
export function turningRange(view: LiveView, direction: keyof SpindleRanges): SpindleRanges['cw'] | null {
  return machineFields.value['spindle'] === 'dial-router' ? null : spindleRange(view, view.message?.snapshot, direction);
}

/** The connected board's ranges, or null: unknown, or a router whose dial sets the speed and not the board. */
export function fileSpeedRanges(view: LiveView | null): SpindleRanges | null {
  return machineFields.value['spindle'] === 'dial-router' ? null : spindleRanges(view, view?.message?.snapshot);
}

/** Null when it is the file's own speed, or when the two directions would differ (the file's direction is not known here). */
function boardSpeed(speed: number, ranges: SpindleRanges | null): number | null {
  if (ranges === null) return null;
  const at = ({ low, high }: SpindleRanges['cw']) => Math.min(high, Math.max(low, speed));
  const cw = at(ranges.cw);
  return cw === speed || cw !== at(ranges.ccw) ? null : cw;
}

/** The longer text takes a second line in the narrow rows. It breaks before the bracket, never inside a number. */
const whole = (text: string) => text.replaceAll(' ', '\u00a0');

/** "10 000, then 18 000 rpm", and "2 000 rpm (file asks 16 000)" where the board's range changes a speed. */
export function speedList(speeds: readonly number[], ranges: SpindleRanges | null, separator: string): string {
  const board = speeds.map(s => boardSpeed(s, ranges));
  if (board.every(b => b === null)) return speeds.map(s => num(s)).join(separator) + ' rpm';
  const one = (s: number, b: number | null | undefined) => b == null ? whole(`${num(s)} rpm`) : `${whole(`${num(b)} rpm`)} ${whole(`(file asks ${num(s)})`)}`;
  return speeds.map((s, i) => one(s, board[i])).join(separator);
}

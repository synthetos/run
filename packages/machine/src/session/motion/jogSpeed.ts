/**
 * The speed the board runs a hold jog's piece at (SAFETY §4.5b, H50): it caps every axis at its own `fr`, whatever F the
 * line names. A piece sized from the requested speed alone ran 500 ms instead of 150 ms on a board with a low `fr`, and
 * four of them queued 10 mm (bench 201, 2026-12-30).
 *
 * Pure. A wrong value here changes how far the machine runs on when the page is gone: safety review applies.
 */
import { overrideView } from '../overrides/model.ts';
import { sessionSettings } from '../settingWrite.ts';
import type { JogAxis, JogFeed, SessionState } from '../types.ts';
import { JOG_AXES, MOTION_LIMITS } from './limits.ts';

const MM_PER_INCH = 25.4;

/** The axis's `fr` in mm/min (degrees on A), from its group as read with its units; undefined when it is not known. */
export function axisRate(s: SessionState, axis: JogAxis): number | undefined {
  const group = s.values[axis];
  const unit = group?.travelUnit;
  if (s.dialect === null || group?.status !== 0 || (unit !== 0 && unit !== 1)) return undefined;
  // A newer individual read may have been printed in different units.
  if ((s.values[`${axis}fr`]?.at ?? -1) >= group.at) return undefined;
  const fr = sessionSettings(s.dialect.id, { [axis]: group })[`${axis}fr`];
  if (typeof fr !== 'number' || !Number.isFinite(fr) || fr <= 0) return undefined;
  return axis !== 'a' && unit === 0 ? fr * MM_PER_INCH : fr;
}

/** The moving axes whose `fr` must be read before a piece can be sized. */
export function unreadRates(s: SessionState, axes: JogFeed['axes']): readonly JogAxis[] {
  return JOG_AXES.filter((a) => axes[a] !== undefined && axisRate(s, a) === undefined);
}

/**
 * One hold-jog piece, mm: at most `pieceMs` at the speed the board runs it. The slowest moving axis counts for a
 * diagonal too, which makes its pieces shorter, never longer. A feed override below 100 % shortens them; one above
 * does not lengthen them. 0 while a rate is not known.
 */
export function holdPieceMm(s: SessionState, axes: JogFeed['axes'], feed: number): number {
  let speed = feed;
  for (const axis of JOG_AXES) {
    if (axes[axis] === undefined) continue;
    const rate = axisRate(s, axis);
    if (rate === undefined) return 0;
    speed = Math.min(speed, rate);
  }
  const override = Math.min(100, overrideView(s)?.standing.feed ?? 100) / 100;
  return Math.max(0.001, ((speed * override) / 60) * (MOTION_LIMITS.pieceMs / 1000));
}

/** Linear and arc motion for the 440.21 model. */
import '../marker.ts';
import { ModelGapError } from './common.ts';
import { tgComputeArc } from './arcs.ts';
import { modelTarget, softLimitExceeded } from './canonical.ts';
import { fpZERO } from './float32.ts';
import { AXES, distance, type Path, type Vec } from './motion.ts';
import { softAlarm, cycleStart, queueBlock } from './tgMachine.ts';
import { ST } from './tgDefinitions.ts';
import type { TgState } from './tgState.ts';

/** `cm_set_model_target()` with axis modes and rotary radius mode (@cite TG canonical_machine.c:430-465). @behaviour TG-AXIS-MODES */
function resolve(board: TgState, target: (number | undefined)[]): Vec {
  const gm = board.gm;
  return modelTarget(target, {
    units: gm.units,
    distance: gm.distance,
    position: gm.position,
    offset: AXES.map((a) => board.settings.num(`g${gm.coord}${a}`)) as Vec,
    num: (k) => board.settings.num(k),
    model: '440.21',
  });
}

/**
 * `cm_test_soft_limits()` (@cite TG canonical_machine.c:480-498). @behaviour TG-SOFT-LIMITS: every homed
 * axis X..C; an axis whose ends are fp_EQ is skipped; an end at or below DISABLE_SOFT_LIMIT is not tested.
 */
function testSoftLimits(board: TgState, target: Vec): number {
  if (board.settings.num('sl') !== 1) return 0;
  return softLimitExceeded(target, board.homed, (k) => board.settings.num(k)) ? ST('SOFT_LIMIT_EXCEEDED') : 0;
}

export function straight(board: TgState, t: (number | undefined)[], rapid: boolean): number {
  const gm = board.gm;
  if (!rapid && !(gm.feed > 0)) return ST('GCODE_FEEDRATE_NOT_SPECIFIED'); // @cite TG canonical_machine.c:996-999
  const target = resolve(board, t);
  const soft = testSoftLimits(board, target);
  if (soft !== 0) return softAlarm(board, soft); // @cite TG canonical_machine.c:882-884, :1003-1005
  cycleStart(board);
  const from = gm.position;
  const length = distance(from, target);
  if (length === 0) return 0;
  const path: Path = { kind: 'line', from, to: target, length };
  queueBlock(board, { kind: 'move', path, feed: feedFor(board, from, target, rapid), line: gm.linenum });
  gm.position = target;
  return 0;
}

/**
 * `cm_arc_feed()` for a G17 center-format arc (@cite TG plan_arc.c:65-182).
 * @behaviour TG-ARC-ANGULAR: equal start and end ANGLES (fp_EQ) are zero angular travel; a block with no
 * X/Y word is a full circle; P adds floor(|P|) turns; a zero-length result is refused with 201 and nothing
 * moves (arcs.ts, @cite TG plan_arc.c:158-167, :276-303).
 * @behaviour TG-ARC-NO-SOFT-LIMIT: the arc soft-limit test is commented out (@cite TG plan_arc.c:170-177).
 */
export function arc(board: TgState, t: (number | undefined)[], ij: (number | undefined)[], rotations: number): number {
  const gm = board.gm;
  if (fpZERO(gm.feed)) return ST('GCODE_FEEDRATE_NOT_SPECIFIED'); // @cite TG plan_arc.c:74-76
  if (gm.feed < 0) throw new ModelGapError('440.21 arc with a negative feed rate');
  if (gm.plane !== 17) throw new ModelGapError('440.21 arcs outside G17');
  const fullCircle = t[0] === undefined && t[1] === undefined; // @cite TG plan_arc.c:161
  const target = resolve(board, t);
  const f = gm.units === 'in' ? 25.4 : 1;
  const i = (ij[0] ?? 0) * f;
  const j = (ij[1] ?? 0) * f;
  const result = tgComputeArc({ from: gm.position, to: target, i, j, clockwise: gm.motionMode === 'g2', fullCircle, rotations });
  if (!result.ok) return ST(result.status); // returned, not an alarm (@cite TG plan_arc.c:262-268)
  // trap zero length arcs that _compute_arc can throw (@cite TG plan_arc.c:166-168)
  if (fpZERO(result.path.length)) return ST('MINIMUM_LENGTH_MOVE');
  // A zero radius with real (helical) length divides by zero in the segment count: not modelled.
  if (fpZERO(result.path.radius)) throw new ModelGapError('440.21 arc with zero I/J radius');
  cycleStart(board);
  queueBlock(board, { kind: 'move', path: result.path, feed: Math.min(gm.feed, board.settings.num('xfr'), board.settings.num('yfr')), line: gm.linenum });
  gm.position = target;
  return 0;
}

function feedFor(board: TgState, from: Vec, to: Vec, rapid: boolean): number {
  const length = distance(from, to);
  let v = rapid ? Infinity : board.gm.feed;
  for (let i = 0; i < 6; i++) {
    const d = Math.abs((to[i] as number) - (from[i] as number));
    if (d === 0) continue;
    const limit = board.settings.num(`${AXES[i] as string}${rapid ? 'vm' : 'fr'}`);
    if (limit > 0) v = Math.min(v, (limit * length) / d);
  }
  return Number.isFinite(v) ? v : 1;
}

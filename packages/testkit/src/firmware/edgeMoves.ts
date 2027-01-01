/** Motion planning and program flow for the edge-next model. */
import '../marker.ts';
import type { GcodeInput } from './gcodeInput.ts';
import { ModelGapError } from './common.ts';
import { enComputeArc } from './arcs.ts';
import { modelTarget, softLimitEnds, softLimitExceeded } from './canonical.ts';
import { fpZERO } from './float32.ts';
import { AXES, distance, zeroVec, type ArcPath, type Block, type Path, type Vec } from './motion.ts';
import { alarm } from './edgeMachine.ts';
import { e060, cycleStart, programFinalize, spindleReset, coolantOff } from './edgeCycle.ts';
import { boardTime } from './edgeOutput.ts';
import { ST, HOLD, FW_BUILD, arcSweeps } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

export function unitFactor(board: EdgeState, units: 'mm' | 'in' | undefined, axis = 0): number {
  if (axis >= 3) return 1; // rotary values in offsets and reports are degrees (E155); targets use modelTarget()
  return (units ?? board.gm.units) === 'in' ? 25.4 : 1;
}

export function coordOffset(board: EdgeState, coord: number): Vec {
  return AXES.map((a) => board.settings.num(`g${coord}${a}`)) as Vec;
}

export function workOffset(board: EdgeState): Vec {
  const c = coordOffset(board, board.gm.coord);
  return c.map((v, i) => v + (board.gm.g92Enabled ? (board.gm.g92[i] as number) : 0) + (board.gm.toolOffset[i] as number)) as Vec;
}

/**
 * The work offset a position report uses (`_position_model()`, @cite EN canonical_machine.c:2630-2636,
 * :2665-2674): the runtime's while a cycle runs or motion is running or held, the model's once both have
 * stopped. So a G92, G10, G54..G59 or M2/M30 parsed ahead of moves still running does not shift the work
 * position those moves report, as on the board. Model limit (uncited): an offset change queued between two
 * moves reaches the runtime with the next move, not when the planner reaches its command.
 */
export function reportOffset(board: EdgeState): Vec {
  return runtimeOffset(board) ?? workOffset(board);
}

function runtimeOffset(board: EdgeState): Vec | null {
  return board.cycle !== 'off' || board.motionState !== 'stop' ? board.runtimeOffset : null;
}

/** What `ofs` prints. At rest it is the model's captured offset, which a program end leaves as it was; `pos` is not. */
export function shownOffset(board: EdgeState): Vec {
  return runtimeOffset(board) ?? board.gm.endOffset ?? workOffset(board);
}

/**
 * `cm_set_model_target()` (@cite EN canonical_machine.c:515-563) with axis modes and rotary radius mode
 * (@behaviour EN-AXIS-MODES). G53 only zeroes the offset (cm_get_active_coord_offset, :314-324);
 * the distance mode still applies, as on the board.
 */
export function resolveTarget(board: EdgeState, g: GcodeInput): Vec {
  const gm = board.gm;
  return modelTarget(g.target, {
    units: gm.units,
    distance: gm.distance,
    position: gm.position,
    offset: g.absoluteOverride === true ? zeroVec() : workOffset(board),
    num: (k) => board.settings.num(k),
    model: 'edge-next',
  });
}

/**
 * Soft limits when `sl`=1 (@cite EN canonical_machine.c:580-598). @behaviour EN-SOFT-LIMITS: every homed
 * axis X..C; an axis whose ends are fp_EQ is skipped; an end at or below DISABLE_SOFT_LIMIT is not tested.
 */
export function testSoftLimits(board: EdgeState, target: Vec): number {
  if (board.settings.num('sl') !== 1) return 0;
  return softLimitExceeded(target, board.homed, (k) => board.settings.num(k)) ? ST('SOFT_LIMIT_EXCEEDED') : 0;
}

export function straight(board: EdgeState, g: GcodeInput, rapid: boolean): number {
  const gm = board.gm;
  if (!rapid && !(gm.feed > 0)) return ST('GCODE_FEEDRATE_NOT_SPECIFIED');
  const target = resolveTarget(board, g);
  const soft = testSoftLimits(board, target);
  if (soft !== 0) {
    alarm(board, soft, 'soft limit'); // cm_alarm on a soft limit (@cite EN canonical_machine.c:1306-1309, :1524-1527)
    return soft;
  }
  const from = gm.position;
  const length = distance(from, target);
  if (length === 0) return 0;
  const path: Path = { kind: 'line', from, to: target, length };
  // G53 zeroes the coordinate offsets the move is queued with (@cite EN canonical_machine.c:314-324).
  queueMove(board, path, moveFeed(board, from, target, rapid), g.absoluteOverride === true ? zeroVec() : workOffset(board));
  return 0;
}

/**
 * `cm_arc_feed()` for a G17 center-format arc (@cite EN plan_arc.c:130-289). Called for every block in
 * G2/G3 motion mode with no other next action, as the executor does (@cite EN gcode_parser.c:692-707).
 * @behaviour EN-ARC-COINCIDENT: end points fp_EQ to the start in both plane axes are a full circle; an
 * fp_ZERO angular travel is an alarm (arcs.ts, @cite EN plan_arc.c:345-371).
 * @behaviour EN-ARC-SOFT-LIMITS: the endpoint and the plane extremes the arc actually sweeps are checked,
 * and a violation is an ALARM (@cite EN plan_arc.c:274-283, :598-639).
 */
export function arc(board: EdgeState, g: GcodeInput): number {
  const gm = board.gm;
  const status = arcStatus(board, g);
  if (status !== null) return status;
  const fullCircle = g.target[0] === undefined && g.target[1] === undefined; // @cite EN plan_arc.c:194-201
  let rotations = fullCircle ? 1 : 0;
  if (g.p !== undefined) {
    const p = g.p as number;
    if (p < 0) return ST('P_WORD_IS_NEGATIVE');
    // `floor(P) - P > 0` is never true, so a fractional P is used as given (@cite EN plan_arc.c:219-227)
    rotations = p;
  }
  const from = gm.position;
  const target = resolveTarget(board, g);
  const f = unitFactor(board, undefined);
  const i = (g.offsets[0] ?? 0) * f;
  const j = (g.offsets[1] ?? 0) * f;
  const k = (g.offsets[2] ?? 0) * f;
  const invalid = offsetStatus(board, i, j, k);
  if (invalid !== null) return invalid;
  const result = enComputeArc({ from, to: target, i, j, clockwise: gm.motionMode === 'g2', fullCircle, rotations });
  if (!result.ok) {
    const status = ST(result.status);
    alarm(board, status, result.status); // ritorno(_compute_arc()) returns a cm_alarm_P status (@cite EN plan_arc.c:275)
    return status;
  }
  const path = result.path;
  if (board.settings.num('sl') === 1) {
    const end = testSoftLimits(board, target);
    const ext = end !== 0 ? end : arcExtentViolation(board, path);
    if (ext !== 0) {
      gm.motionMode = 'cancel';
      alarm(board, ext, 'arc soft_limits');
      return ext;
    }
  }
  queueMove(board, path, Math.min(gm.feed, board.settings.num('xfr'), board.settings.num('yfr')));
  return 0;
}

/** `_test_arc_soft_limit_plane_axis()` (@cite EN plan_arc.c:610-624): the same skips as cm_test_soft_limits(). */
function arcExtentViolation(board: EdgeState, p: ArcPath): number {
  const check = (center: number, axis: number, maxAngle: number): number => {
    const ends = softLimitEnds(axis, board.homed, (key) => board.settings.num(key));
    if (ends === null) return 0;
    if (ends.max !== null && arcSweeps(p, maxAngle) && center + p.radius > ends.max) return ST('SOFT_LIMIT_EXCEEDED');
    if (ends.min !== null && arcSweeps(p, maxAngle + Math.PI) && center - p.radius < ends.min) return ST('SOFT_LIMIT_EXCEEDED');
    return 0;
  };
  const s0 = check(p.center0, p.axis0, Math.PI / 2);
  return s0 !== 0 ? s0 : check(p.center1, p.axis1, 0);
}

export function moveFeed(board: EdgeState, from: Vec, to: Vec, rapid: boolean): number {
  // Coarse: the slowest axis limit (vm for G0, fr for G1) bounds the move's speed.
  const length = distance(from, to);
  let v = rapid ? Infinity : board.gm.feed;
  for (let i = 0; i < 6; i++) {
    const d = Math.abs((to[i] as number) - (from[i] as number));
    if (d === 0) continue;
    const a = AXES[i] as string;
    const limit = board.settings.num(rapid ? `${a}vm` : `${a}fr`);
    if (limit > 0) v = Math.min(v, (limit * length) / d);
  }
  return Number.isFinite(v) ? v : 1;
}

export function queueMove(board: EdgeState, path: Path, feed: number, offset: Vec = workOffset(board)): void {
  // _queue_line(): the cycle starts before the move is queued (@cite EN canonical_machine.c:1258-1278)
  cycleStart(board);
  const block: Block = { kind: 'move', path, feed, line: board.gm.linenum };
  board.queuedOffset.set(block, offset);
  // The startup gate opens when the first ALINE meets an empty, idle planner (@cite EN planner.c:497-504)
  if (board.motion.queue.length === 0 && board.motion.runtimeIdle() && board.hold === HOLD.OFF && board.cycle === 'machining') {
    board.startupPending = true;
    board.startupStarted = boardTime(board);
  }
  queueBlock(board, block);
  board.gm.position = [...path.to];
}

export function queueBlock(board: EdgeState, block: Block): void {
  board.motion.push(block);
  // A committed successor ends the startup delay early (@cite EN planner.c:511-514)
  if (board.startupPending && board.motion.queue.length >= 2) board.startupPending = false;
}

export function queueCommand(board: EdgeState, label: string, run: () => void): void {
  queueBlock(board, { kind: 'command', label, line: board.gm.linenum, run });
}

/**
 * `cm_program_stop()` queues `_exec_program_stop` (@cite EN canonical_machine.c:2273-2285). @behaviour EN-M0
 * The hold reports the runtime's line, which only a move sets (450.07 plan_exec.c:478): the line before the stop.
 */
export function programStop(board: EdgeState): void {
  queueBlock(board, { kind: 'command', label: 'program stop', line: null, run: () => {
    programFinalize(board, 'programStop');
    board.programPaused = true;
    board.hold = HOLD.HOLD;
    board.motionState = 'hold';
  } });
}

/** G54..G59 and G92 to G92.3 queue `_exec_offset`, which captures the offset in force when the blocks before it are done (450.08 cm_coords.c:516-656). */
export function noteOffsetCommand(board: EdgeState): void {
  board.gm.offsetBehind = board.motion.queue.at(-1) ?? null; // a move that runs is still in the queue
}

function offsetQueued(board: EdgeState): boolean {
  return board.gm.offsetBehind !== null && board.motion.queue.includes(board.gm.offsetBehind);
}

/** `cm_program_end()` (@cite EN canonical_machine.c:2292-2333): spindle and coolant off at runtime (@behaviour EN-PROGRAM-END). */
export function programEnd(board: EdgeState): void {
  // 450.07 cycle_feedhold.c:979–999: reset model offsets at parse time.
  // gco is the default (1 = G54), not the system selected for the last cut. The offset `ofs` shows is not captured
  // here: it stays the last cut's, unless a queued offset command captures it later (bench 201, 450.08, 2026-12-31).
  board.gm.endOffset = offsetQueued(board) ? null : workOffset(board);
  board.gm.coord = 53 + (board.settings.num('gco') || 1);
  board.gm.g92Enabled = false;
  board.gm.g92 = zeroVec();
  board.gm.motionMode = 'cancel';
  board.gm.distance = 'abs';
  queueCommand(board, 'program end', () => {
    board.overrides.reset();
    spindleReset(board);
    coolantOff(board);
    board.feedGaps.setJob(0, boardTime(board));
    programFinalize(board, 'programEnd');
  });
}

function arcStatus(board: EdgeState, g: GcodeInput): number | null {
  const gm = board.gm;
  const g1Word = g.motion !== undefined;
  const offsetWord = g.offsets.some((o) => o !== undefined);
  const pWord = g.p !== undefined;
  // F, P or another non-modal with no offsets in a block without G2/G3: STAT_OK, no motion (@cite EN plan_arc.c:151-155)
  if (!g1Word && !offsetWord) return 0;
  // 'G2 F100': a G2/G3 word with no XYZ axis, offset or P only sets the mode (@cite EN plan_arc.c:157-163)
  if (!(g.target.slice(0, 3).some((t) => t !== undefined) || offsetWord || pWord)) return 0;
  if (fpZERO(gm.feed)) return ST('GCODE_FEEDRATE_NOT_SPECIFIED'); // @cite EN plan_arc.c:171-173
  if (gm.plane !== 17) throw new ModelGapError('edge-next arcs outside G17');
  if (gm.arcDistance === 'abs') throw new ModelGapError('edge-next G90.1 arc centres');
  return null;
}

function offsetStatus(board: EdgeState, i: number, j: number, k: number): number | null {
  if (fpZERO(i) && fpZERO(j) && fpZERO(k)) {
    const status = ST('ARC_OFFSETS_MISSING_FOR_SELECTED_PLANE'); // @cite EN plan_arc.c:267-271
    if ((board.options.build?.fb ?? FW_BUILD) < 450.04) alarm(board, status, 'arc offsets missing or zero'); // @behaviour EN-ARC-REFUSAL: N104 refuses without alarm from 450.04
    return status;
  }
  if (fpZERO(Math.hypot(i, j))) {
    if (e060(board)) return ST('ARC_OFFSETS_MISSING_FOR_SELECTED_PLANE');
    throw new ModelGapError('edge-next G17 arc with zero I/J radius (K only)');
  }
  return null;
}

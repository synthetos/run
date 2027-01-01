/** Ordered block execution, coordinate changes and homing for the edge-next model. */
import '../marker.ts';
import { ModelGapError } from './common.ts';
import { motionInputStatus, type GcodeInput } from './gcodeInput.ts';
import { AXES, zeroVec, type Vec } from './motion.ts';
import { outputsInhibited } from './edgeCycle.ts';
import { unitFactor, coordOffset, resolveTarget, straight, arc, queueMove, queueBlock, queueCommand, noteOffsetCommand, programStop, programEnd } from './edgeMoves.ts';
import { offsetsChanged } from './edgeOffsetSave.ts';
import { boardTime, respond } from './edgeOutput.ts';
import { ST, edge45007OrLater } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

export function executeBlock(board: EdgeState, g: GcodeInput): number {
  const gm = board.gm;
  const hasAxes = g.target.some((t) => t !== undefined);
  const invalidMotion = motionInputStatus(g, gm.motionMode);
  if (invalidMotion !== null) return invalidMotion;
  const override = board.overrideWire.queue(g);
  if (override !== 0) return override;
  // A line without N sets 0, which is never echoed (@cite EN gcode_parser.c:368, :640; json_parser.c:1004; bench 201,
  // 2026-12-31: M5 after a numbered job answered an empty `r` at jv 4).
  gm.linenum = g.linenum ?? 0;
  // @behaviour EN-FEED-UNITS-ORDER: cm_set_feed_rate() runs before cm_set_units_mode(), and _to_millimeters()
  // reads the model's units, so F in a block that also changes G20/G21 is in the PREVIOUS units
  // (@cite EN gcode_parser.c:634-636, :656; canonical_machine.c:1438-1448; canonical_machine.h:42)
  if (g.feed !== undefined) gm.feed = g.feed * unitFactor(board, undefined);
  if (g.s !== undefined) gm.spindleSpeed = g.s;
  queueOutputs(board, g);
  if (g.nextAction === 'dwell') {
    const p = g.p ?? 0;
    if (p < 0) return ST('P_WORD_IS_NEGATIVE');
    queueBlock(board, { kind: 'dwell', ms: p * 1000, line: gm.linenum });
  }
  const tool = toolLength(board, g);
  if (tool !== 0) return tool;
  if (g.coord !== undefined || g.nextAction === 'setOrigin' || g.nextAction === 'resetOrigin') noteOffsetCommand(board);
  applyModes(board, g);
  const status = runAction(board, g, hasAxes);
  // cm_set_absolute_override(false) captures the offsets in force, also after a refused action (gcode_parser.c:723).
  gm.endOffset = null;
  if (status !== 0) return status;
  finishBlock(board, g);
  return 0;
}

// ---- homing (model limit LIM-EN-HOMING)

function lostLatch(board: EdgeState, axis: number, min: boolean): boolean {
  return board.options.lostZLatch === true && axis === 2 && min && (board.options.build?.fb ?? 0) >= 450.07;
}

/**
 * G28.2: every named axis must have exactly one homing switch (mode 1 or 3), a search velocity and a mode
 * other than disabled, else the block fails with HOMING_ERROR_HOMING_INPUT_MISCONFIGURED (246) and nothing
 * moves. No axis named: HOMING_ERROR_BAD_OR_NO_AXIS. Axes home in the firmware order Z, X, Y, A.
 */
function homing(board: EdgeState, g: GcodeInput): number {
  const named = [2, 0, 1, 3].filter((i) => g.target[i] !== undefined);
  if (named.length === 0) return ST('HOMING_ERROR_BAD_OR_NO_AXIS');
  const homingBit = (m: number): boolean => (m & 1) === 1 && m !== 4;
  for (const i of named) {
    const a = AXES[i] as string;
    const sn = homingBit(board.settings.num(`${a}sn`));
    const sx = homingBit(board.settings.num(`${a}sx`));
    if (board.settings.num(`${a}am`) === 0 || sn === sx || !(board.settings.num(`${a}sv`) > 0)) return ST('HOMING_ERROR_HOMING_INPUT_MISCONFIGURED');
  }
  board.homingCycle = true;
  let cur: Vec = [...board.gm.position];
  for (const i of named) {
    const a = AXES[i] as string;
    const toMin = homingBit(board.settings.num(`${a}sn`));
    const tn = board.settings.num(`${a}tn`);
    const tm = board.settings.num(`${a}tm`);
    const end = toMin ? tn : tm;
    const sign = toMin ? -1 : 1;
    const bound = Math.abs(tm - tn) + Math.max(0, board.settings.num(`${a}lb`));
    const closed = a === board.options.closedHomeSwitch;
    const missing = closed || a === board.options.missingHomeSwitch || lostLatch(board, i, toMin);
    const search = searchLength({ closed, missing, backoff: board.settings.num(`${a}lb`), bound, distance: sign * (end - (cur[i] as number)) });
    if (search > 0) {
      const to = [...cur] as Vec;
      to[i] = (cur[i] as number) + (closed ? -sign : sign) * search;
      queueMove(board, { kind: 'line', from: cur, to, length: search }, board.settings.num(`${a}sv`));
      if (missing) cur = to;
    }
    if (missing) {
      queueCommand(board, 'homing failed', () => {
        board.completedHome = false;
        board.homed[i] = false;
        board.homingCycle = false;
        respond(board, closed ? 247 : 240, {}, { tid: undefined, msg: `Homing error - ${a.toUpperCase()} axis` });
      });
      break;
    }
    const homedAt = [...cur] as Vec;
    homedAt[i] = end;
    const last = i === named[named.length - 1];
    queueCommand(board, `homing ${a}`, () => {
      board.motion.setPosition(homedAt);
      board.homed[i] = true;
      if (last) { board.homingCycle = false; board.completedHome = true; }
    });
    cur = homedAt;
  }
  board.gm.position = [...cur];
  return 0;
}

/** G28.3: the named axes' machine position is set to the given values and they are marked homed; no motion. */
function setAbsoluteOrigin(board: EdgeState, g: GcodeInput): void {
  const values: (number | undefined)[] = g.target.map((t, i) => (t === undefined ? undefined : t * unitFactor(board, undefined, i)));
  values.forEach((v, i) => {
    if (v !== undefined) board.gm.position[i] = v;
  });
  queueCommand(board, 'set absolute origin', () => {
    // A manual origin sets hom.<axis> but does not assert global home on 450.07.
    const pos = board.motion.position(boardTime(board));
    values.forEach((v, i) => {
      if (v === undefined) return;
      pos[i] = v;
      board.homed[i] = true;
    });
    board.motion.setPosition(pos);
  });
}

function queueOutputs(board: EdgeState, g: GcodeInput): void {
  // @behaviour EN-T-M6: T only selects (cm_select_tool sets tool_select now); M6 queues _exec_change_tool, which sets
  // the reported `tool` when it runs, behind the queued moves (@cite EN canonical_machine.c:1556-1574).
  if (g.tool !== undefined) board.toolSelect = g.tool;
  if (g.toolChange === true) {
    const next = board.toolSelect;
    queueCommand(board, 'M6 tool change', () => { board.gm.tool = next; }); // stores the tool only (PN §9.3)
  }
  if (g.spindle !== undefined) {
    const mode = g.spindle;
    // Spindle M-codes are queued and run in order; outputs stay off while inhibited (@cite EN spindle.c:182-193)
    queueCommand(board, `spindle ${mode}`, () => {
      // @behaviour EN-SPINDLE-QUEUED
      board.spindle = outputsInhibited(board) ? 'off' : mode;
      if (board.spindle !== 'off') board.spindleCcw = board.spindle === 'ccw';
    });
  }
  if (g.mist !== undefined || g.flood !== undefined) {
    const mist = g.mist;
    const flood = g.flood;
    queueCommand(board, 'coolant', () => {
      if (mist === true) board.mist = !outputsInhibited(board);
      if (flood === true) board.flood = !outputsInhibited(board);
      if (flood === false) {
        board.flood = false;
        board.mist = false;
      }
    });
  }
}

/**
 * Model limit LIM-EN-TOOL-LENGTH: `cm_tool_offset_set()` and `cm_tool_offset_cancel()` (@cite 450.08
 * cm_coords.c:729-750). Units of the same block count already; nothing moves.
 */
function toolLength(board: EdgeState, g: GcodeInput): number {
  const gm = board.gm;
  if (g.toolLength === undefined) return 0;
  if (g.toolLength === 'cancel') {
    gm.toolOffset = zeroVec();
    return 0;
  }
  if (g.target.every((t) => t === undefined)) return ST('GCODE_AXIS_IS_MISSING');
  if (g.target.some((t, i) => i >= 3 && t !== undefined)) throw new ModelGapError('edge-next G43.1 with A, B or C');
  gm.toolOffset = gm.toolOffset.map((v, i) => (g.target[i] === undefined ? v : g.target[i] * unitFactor(board, g.units, i))) as Vec;
  return 0;
}

function applyModes(board: EdgeState, g: GcodeInput): void {
  const gm = board.gm;
  if (g.plane !== undefined) gm.plane = g.plane;
  if (g.units !== undefined) gm.units = g.units;
  if (g.coord !== undefined) gm.coord = g.coord;
  if (g.distance !== undefined) gm.distance = g.distance;
  if (g.arcDistance !== undefined) gm.arcDistance = g.arcDistance;
}

function setCoord(board: EdgeState, g: GcodeInput): number {
  const gm = board.gm;
  // Model limit LIM-EN-G10 (uncited): L2 sets the offset to the value given; L20 so that the current position reads
  // the value given (EN allows L2 and L20 only, SAFETY §4.7). P1..P6 select G54..G59. Saved as in edgeOffsetSave.ts.
  const p = g.p;
  if (g.l !== 2 && g.l !== 20) return ST('GCODE_COMMAND_UNSUPPORTED');
  if (p === undefined || p !== Math.trunc(p) || p < 1 || p > 6) return ST('P_WORD_IS_INVALID');
  const coord = 53 + p;
  const pos = gm.position;
  for (let i = 0; i < 6; i++) {
    const t = g.target[i];
    if (t === undefined) continue;
    const name = `g${coord}${AXES[i] as string}`;
    const value = g.l === 2 ? t * unitFactor(board, undefined, i) : (pos[i] as number) - t * unitFactor(board, undefined, i) - (gm.g92Enabled ? (gm.g92[i] as number) : 0) - (gm.toolOffset[i] as number);
    board.settings.setRam(name, value);
  }
  offsetsChanged(board);
  return 0;
}

function runMotion(board: EdgeState, g: GcodeInput, hasAxes: boolean): number {
  const gm = board.gm;
  let status = 0;
  if (g.motion !== undefined) gm.motionMode = g.motion;
  if (gm.motionMode === 'g2' || gm.motionMode === 'g3') status = arc(board, g);
  else if (hasAxes && (gm.motionMode === 'g0' || gm.motionMode === 'g1')) status = straight(board, g, gm.motionMode === 'g0');
  return status;
}

function runAction(board: EdgeState, g: GcodeInput, hasAxes: boolean): number {
  const gm = board.gm;
  let status = 0;
  switch (g.nextAction) {
    case '28.1':
    case '30.1':
    case '28':
    case '30':
      status = storedAction(board, g, g.nextAction);
      break;
    case 'motionSync':
      // controller_request_motion_sync() (@cite EN controller.c:563-574)
      if (board.motionSync !== null) return ST('COMMAND_NOT_ACCEPTED');
      board.motionSyncRequested = { tid: board.currentTid };
      break;
    case 'setOrigin':
      setOrigin(board, g);
      break;
    case 'resetOrigin':
      gm.g92 = zeroVec();
      gm.g92Enabled = false;
      break;
    case 'homing':
      status = homing(board, g);
      break;
    case 'setAbsoluteOrigin':
      setAbsoluteOrigin(board, g);
      break;
    case 'probe': {
      const target = resolveTarget(board, g);
      const from = gm.position;
      const travelMm = Math.hypot(...[0, 1, 2].map((i) => (target[i] as number) - (from[i] as number)));
      status = board.probe.command({ feed: gm.feed, flags: g.target.map((t) => t !== undefined), target, travelMm, incremental: gm.distance === 'inc' });
      break;
    }
    case 'setCoord': {
      status = setCoord(board, g);
      break;
    }
    case undefined:
      // The axis words of G43.1 set the tool length; they move nothing.
      if (g.toolLength !== 'set') status = runMotion(board, g, hasAxes);
      break;
    default:
      break;
  }
  return status;
}

function finishBlock(board: EdgeState, g: GcodeInput): void {
  if (g.programFlow === 'stop') programStop(board);
  else if (g.programFlow === 'optionalStop') {
    // @behaviour EN-M1-OS: M1 stops only with `os`=1 (@cite EN canonical_machine.c:2287-2290)
    if (board.settings.num('os') === 1) programStop(board);
  } else if (g.programFlow === 'end') programEnd(board);
}

// @behaviour EN-NAMED-RETURN: TinyG #320 (20fffd1f). Both legs use the normal planner and soft limits.
function storedReturn(board: EdgeState, g: GcodeInput, stored: Vec): number {
  const named = g.target.some(value => value !== undefined);
  if (named) {
    const status = straight(board, g, true);
    if (status !== 0) return status;
  }
  const selective = named && edge45007OrLater(board.options.build?.fb);
  const target = stored.map((value, i) => {
    if (selective && g.target[i] === undefined) return undefined;
    const delta = board.gm.distance === 'inc' ? value - board.gm.position[i]! : value;
    return delta / unitFactor(board, undefined, i);
  });
  return straight(board, { ...g, target, absoluteOverride: true }, true);
}

function storedAction(board: EdgeState, g: GcodeInput, code: string): number {
  const key = code.startsWith('28') ? 'g28' : 'g30';
  if (!code.endsWith('.1')) return storedReturn(board, g, board.gm[key]);
  board.gm[key] = [...board.gm.position];
  return 0;
}

function setOrigin(board: EdgeState, g: GcodeInput): void {
  const gm = board.gm;
  const pos = gm.position;
  for (let i = 0; i < 6; i++) {
    const t = g.target[i];
    if (t !== undefined) gm.g92[i] = (pos[i] as number) - (coordOffset(board, gm.coord)[i] as number) - (gm.toolOffset[i] as number) - t * unitFactor(board, undefined, i);
  }
  gm.g92Enabled = true;
}

function searchLength({ closed, missing, backoff, bound, distance }: { closed: boolean; missing: boolean; backoff: number; bound: number; distance: number }): number {
  if (closed) return Math.max(0, backoff);
  return missing ? bound : Math.min(bound, Math.max(0, distance));
}

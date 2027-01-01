/** Readouts for GET and status reports for the edge-next model. */
import '../marker.ts';
import { AXES } from './motion.ts';
import { fixed, type OutObject, type OutValue } from './output.ts';
import { groupMembers, token, type TokenInfo } from './table.ts';
import { machineStatus } from './edgeMachine.ts';
import { layout3, spindleSpeedInUse } from './edgeCycle.ts';
import { unitFactor, reportOffset, shownOffset } from './edgeMoves.ts';
import { boardTime } from './edgeOutput.ts';
import { edge45007OrLater, T, FW_BUILD, FW_VERSION, HW_PLATFORM, HW_VERSION } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

/** A readable value, formatted with the token's precision, or undefined when not modelled. */
export function readValue(board: EdgeState, key: string): OutValue | undefined {
  const info = token(T, key);
  if (info === undefined) return undefined;
  const now = boardTime(board);
  board.motion.advance(now);
  const p = info.precision;
  const axis = AXES.indexOf(key.slice(-1) as 'x');
  const reading = { info, p, axis, key };
  switch (info.get) {
    case 'cm_get_stat':
      return machineStatus(board);
    case 'cm_get_hold':
      return board.hold;
    case 'cm_get_macs':
      return ['initializing', 'ready', 'alarm', 'programStop', 'programEnd', 'cycle', 'interlock', 'shutdown', 'panic'].indexOf(board.machine);
    case 'cm_get_cycs':
      return board.cycle === 'off' ? 0 : board.cycle === 'probe' ? 3 : 1;
    case 'cm_get_mots':
      return ['stop', 'run', 'hold'].indexOf(board.motionState);
    case 'cm_get_vel':
      return fixed(board.motion.reportedVelocity(now, board.options.reportedRampMs) / unitFactor(board, undefined), p);
    case 'cm_get_feed':
      return fixed(board.gm.feed / unitFactor(board, undefined), p);
    case 'cm_get_line':
      return board.motion.line();
    case 'cm_get_pos': {
      const pos = board.motion.position(now);
      return fixed(((pos[axis] as number) - (reportOffset(board)[axis] as number)) / unitFactor(board, undefined, axis), p);
    }
    case 'cm_get_mpo':
      return fixed(board.motion.position(now)[axis] as number, p);
    case 'cm_get_ofs':
      return fixed(shownOffset(board)[axis] as number, p);
    default: return modalValue(board, reading);
  }
}

function modalValue(board: EdgeState, reading: Reading): OutValue | undefined {
  const { info } = reading;
  switch (info.get) {
    case 'cm_get_unit':
      return board.gm.units === 'in' ? 0 : 1;
    case 'cm_get_coor':
      return board.gm.coord - 53;
    case 'cm_get_dist':
      return board.gm.distance === 'abs' ? 0 : 1;
    case 'cm_get_admo':
      return board.gm.arcDistance === 'abs' ? 0 : 1;
    // The active plane, 0 G17, 1 G18, 2 G19 (@cite EN canonical_machine.c cm_get_plan; config_app.c:158).
    case 'cm_get_plan':
      return board.gm.plane - 17;
    case 'cm_get_frmo':
      return 1;
    case 'cm_get_momo':
      return ['g0', 'g1', 'g2', 'g3', 'cancel'].indexOf(board.gm.motionMode);
    case 'cm_get_toolv':
      return board.gm.tool;
    case 'cm_get_home':
      return Number(edge45007OrLater(board.options.build?.fb) ? board.completedHome : board.homed.slice(0, 3).every(Boolean));
    default: return outputValue(board, reading);
  }
}

function outputValue(board: EdgeState, reading: Reading): OutValue | undefined {
  const { info, p } = reading;
  switch (info.get) {
    // @behaviour EN-SPINDLE-READOUTS: the outputs as last driven by the queued executors, not the model
    // (@cite EN spindle.c:115-117, :219-223; canonical_machine.c:1644-1645, :1650, :1699)
    case 'spindle_get_spe':
      return board.spindle === 'off' ? 0 : 1;
    case 'spindle_get_spc':
      return board.spindle === 'off' ? 0 : board.spindle === 'cw' ? 1 : 2;
    case 'spindle_get_spd':
      return board.spindleCcw ? 1 : 0;
    case 'spindle_get_sps':
      return fixed(spindleSpeedInUse(board), p);
    case 'coolant_get_cof':
      return board.flood ? 1 : 0;
    case 'coolant_get_com':
      return board.mist ? 1 : 0;
    default:
      break;
  }
  return settingValue(board, reading);
}

interface Reading { info: TokenInfo; p: number; axis: number; key: string }

function settingValue(board: EdgeState, { info, p, axis, key }: Reading): OutValue | undefined {
  switch (info.get) {
    case 'qr_get':
      return board.motion.available();
    case 'get_rx':
      return board.ring.free;
    case 'hw_get_id':
      return board.options.id ?? 'SIM-EN-0001';
    case 'hw_get_fstk':
      return 1000; // model placeholder for free stack
    case 'get_legacy_zero':
      return 0;
  }
  return hardwareValue(board, { info, p, axis, key });
}

function hardwareValue(board: EdgeState, { info, p, axis, key }: Reading): OutValue | undefined {
  if (key === 'fb') return fixed(board.options.build?.fb ?? FW_BUILD, p);
  if (key === 'fv') return fixed(board.options.build?.fv ?? FW_VERSION, p);
  if (key === 'hp') return HW_PLATFORM;
  if (key === 'hv') return fixed(board.options.build?.hv ?? HW_VERSION, p);
  return inputValue(board, { info, p, axis, key });
}

function inputValue(board: EdgeState, { info, p, axis, key }: Reading): OutValue | undefined {
  // Input states (`get_int`, read-only): what the test drives, 0 otherwise.
  const input = /^in([1-8])$/.exec(key);
  if (input !== null) return board.probe.read(Number(input[1])) ?? board.options.inputs?.(Number(input[1])) ?? 0;
  if (info.group === 'hom' && axis >= 0) return board.homed[axis] ? 1 : 0;
  if (storedGroup(info.group) && axis >= 0) return fixed(printedUnits(board, key, board.gm[info.group][axis]!), p);
  // The active G92 offset (0 while G92 is off).
  if (info.group === 'g92' && axis >= 0) return fixed(printedUnits(board, key, board.gm.g92Enabled ? (board.gm.g92[axis] as number) : 0), p);
  if (['get_flt', 'get_ui8', 'get_int', 'get_u32', 'get_data', 'cm_get_am'].includes(info.get)) {
    const v = board.settings.get(key);
    if (typeof v === 'number') return fixed(printedUnits(board, key, v), p);
    return fixed(0, p);
  }
  return undefined;
}

/**
 * A value as the serializer prints it: linear coordinates, rates, travel and rotary radii (`F_CONVERT`)
 * in inches while the model is in G20 (@cite EN json_parser.c:828; config_app.c:858-871, :388-450). The other
 * `F_CONVERT` tokens still print in mm here (LIM-EN-PRINT-UNITS).
 */
function printedUnits(board: EdgeState, key: string, mm: number): number {
  return board.gm.units === 'in' && /^(?:(?:g5[4-9]|g92|g28|g30)[xyz]|[xyz](?:vm|fr|tn|tm)|[abc]ra)$/.test(key) ? mm / 25.4 : mm;
}

export function groupValues(board: EdgeState, group: string): OutObject {
  const out: Record<string, OutValue> = {};
  for (const name of groupMembers(T, group)) {
    if (layout3(board) && ['spph', 'spde', 'coph'].includes(name)) continue;
    const v = readValue(board, name);
    if (v === undefined) continue;
    const k = group !== 'sys' && name.startsWith(group) ? name.slice(group.length) : name;
    out[k] = v;
  }
  return out;
}

function storedGroup(group: unknown): group is 'g28' | 'g30' { return group === 'g28' || group === 'g30'; }

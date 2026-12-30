/** Status reports and readouts for the 440.21 model. */
import '../marker.ts';
import { AXES } from './motion.ts';
import { fixed, serialize, type OutObject, type OutValue } from './output.ts';
import { token, type TokenInfo } from './table.ts';
import { machineStatus } from './tgMachine.ts';
import { println, boardTime } from './tgOutput.ts';
import { T, FW_VERSION, HW_PLATFORM, HW_VERSION, SR_DEFAULTS } from './tgDefinitions.ts';
import type { TgState } from './tgState.ts';

export function readValue(board: TgState, key: string): OutValue | undefined {
  const info = token(T, key);
  if (info === undefined) return undefined;
  const now = boardTime(board);
  board.motion.advance(now);
  const p = info.precision;
  const axis = AXES.indexOf(key.slice(-1) as 'x');
  const f = board.gm.units === 'in' ? 25.4 : 1;
  switch (info.get) {
    case 'cm_get_stat':
      return machineStatus(board);
    case 'cm_get_hold':
      return board.hold;
    case 'cm_get_vel':
      return fixed(board.motion.velocity(now) / f, p);
    case 'cm_get_feed':
      return fixed(board.gm.feed / f, p);
    case 'cm_get_line':
      return board.motion.line();
    case 'cm_get_pos': {
      const off = board.settings.num(`g${board.gm.coord}${AXES[axis] as string}`);
      return fixed(((board.motion.position(now)[axis] as number) - off) / (axis < 3 ? f : 1), p);
    }
    case 'cm_get_mpo':
      return fixed(board.motion.position(now)[axis] as number, p);
    default: return modalValue(board, key, info, axis);
  }
}

function modalValue(board: TgState, key: string, info: TokenInfo, axis: number): OutValue | undefined {
  const p = info.precision;
  switch (info.get) {
    case 'cm_get_unit':
      return board.gm.units === 'in' ? 0 : 1;
    case 'cm_get_coor':
      return board.gm.coord - 53;
    case 'cm_get_dist':
      return board.gm.distance === 'abs' ? 0 : 1;
    case 'cm_get_frmo':
      return 1;
    // Model limit (uncited, LIM-TG-STATE-READS): `home` reads 1 when X, Y and Z are homed, the tool is the model's,
    // and `ofs` is the active G54..G59 offset (the 440.21 model has no G92).
    case 'cm_get_home':
      return board.homed.slice(0, 3).every(Boolean) ? 1 : 0;
    case 'cm_get_toolv':
      return 0;
    case 'cm_get_ofs':
      return fixed(board.settings.num(`g${board.gm.coord}${AXES[axis] as string}`), p);
    case 'cm_get_momo':
      return ['g0', 'g1', 'g2', 'g3', 'cancel'].indexOf(board.gm.motionMode);
    default: return settingValue(board, key, info, axis);
  }
}

function settingValue(board: TgState, key: string, info: TokenInfo, axis: number): OutValue | undefined {
  const p = info.precision;
  switch (info.get) {
    case 'qr_get':
      return board.motion.available();
    case 'get_rx':
      return board.ring.free;
    case 'hw_get_id':
      return board.options.id ?? 'SIM-TG-0001';
    default:
      break;
  }
  if (key === 'fb') return fixed(board.build, p);
  if (key === 'fv') return fixed(FW_VERSION, p);
  if (key === 'hp') return fixed(HW_PLATFORM, p);
  if (key === 'hv') return fixed(HW_VERSION, p);
  if (info.group === 'hom' && axis >= 0) return board.homed[axis] ? 1 : 0;
  // TG config.c:236-241 and json_parser.c:389-392 print TYPE_DATA as a hex string.
  if (info.get === 'get_data') return '0x' + (board.settings.num(key) >>> 0).toString(16);
  if (['get_flt', 'get_ui8', 'get_int', 'get_u32', 'cm_get_am'].includes(info.get)) {
    const v = board.settings.get(key);
    return fixed(typeof v === 'number' ? v : 0, p);
  }
  return undefined;
}

// ---------------------------------------------------------------- reports and output

export function srValues(board: TgState, all: boolean): OutObject {
  const out: Record<string, OutValue> = {};
  for (const key of SR_DEFAULTS) {
    const v = readValue(board, key);
    if (v === undefined) continue;
    if (all || board.lastSr[key] !== serialize(v)) out[key] = v;
  }
  return out;
}

export function snapshotSr(board: TgState): void {
  board.lastSr = {};
  for (const key of SR_DEFAULTS) {
    const v = readValue(board, key);
    if (v !== undefined) board.lastSr[key] = serialize(v);
  }
}

export function srDiffers(board: TgState): boolean {
  if (board.settings.num('sv') === 0 || board.reportsSuppressed) return false;
  return Object.keys(srValues(board, false)).length > 0;
}

export function statusReportCallback(board: TgState, now: number): void {
  const sv = board.settings.num('sv');
  if (sv === 0 || board.reportsSuppressed || now - board.lastSrAt < board.settings.num('si')) return;
  const changed = srValues(board, sv === 2);
  if (Object.keys(changed).length === 0) return;
  for (const [k, v] of Object.entries(changed)) board.lastSr[k] = serialize(v);
  board.lastSrAt = now;
  println(board, serialize({ sr: changed }, board.settings.num('js') === 0));
  board.progress++;
}

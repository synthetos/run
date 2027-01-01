/** Firmware defaults, data types and stateless helpers for the edge-next model. */
import '../marker.ts';
import type { MotionMode } from './gcodeInput.ts';
import type { GcodeSyntax } from './gcode.ts';
import { parseHostJson, type HostValue } from './hostJson.ts';
import { zeroVec, type ArcPath, type Block, type Vec } from './motion.ts';
import type { OutValue } from './output.ts';
import type { SettingValue } from './settings.ts';
import { EN_TABLE, statusCode } from './table.ts';

export const T = EN_TABLE;
export const ST = (name: string): number => statusCode(T, name);

export const CHAR = { RESET: 0x18, FEEDHOLD: 0x21, KILL: 0x04, FLUSH: 0x25, END_HOLD: 0x7e, ENQ: 0x05, XON: 0x11, XOFF: 0x13, CR: 0x0d, LF: 0x0a } as const;

/** RX_BUFFER_SIZE (@cite EN xio/xio_usart.h:54). */
export const RX_BUFFER_SIZE = 250;
/** XOFF above 30 %, XON below 15 % of the ring (@cite EN xio/xio_usart.h:68-69). */
export const XOFF_HI = RX_BUFFER_SIZE * 0.3;
export const XOFF_LO = RX_BUFFER_SIZE * 0.15;
/** Line mode: 12 headers in a 1000-byte pool; a new buffer needs more than 255 bytes free (@cite EN xio.h:215-217). */
export const RX_HEADERS = 12;
export const RX_POOL_SIZE = 1000;
export const RX_REQUESTED_SIZE = 255;
/** Planner pool and the headroom a line needs (@cite EN planner.h:83-84). */
export const PLANNER_POOL = 32;
export const PLANNER_HEADROOM = 12;
/** @cite EN planner.c:78 */
export const PLANNER_STARTUP_MS = 50;
/** TOOL_SELECT_MAX (@cite EN canonical_machine.h:326-330). */
export const TOOL_MAX = 31;
/** OUTPUT_BUFFER_LEN: the serialized response must fit (@cite EN controller.h:32). */
export const OUTPUT_BUFFER_LEN = 512;

/** hw_hard_reset() arms the watchdog at WDTO_15MS (@cite EN hardware.c:159). */
export const WATCHDOG_RESET_MS = 15;
/** RT_HB_MAX: the longest rt heartbeat interval, seconds (@cite EN runtime.h:15). */
export const RT_HB_MAX = 60;

export const HOLD = { OFF: 0, REQUESTED: 1, SYNC: 2, DECEL_CONTINUE: 3, DECEL_TO_ZERO: 4, PENDING: 5, HOLD: 6 } as const;

/** Identity (@cite EN tinyg.h:52-57). */
export const FW_BUILD = 450.01;
export const FW_VERSION = 0.97;
export const HW_PLATFORM = 1;
export const HW_VERSION = 8;

/**
 * EN G-code syntax: E161 keeps invalid characters, E159 `E` is a word, a lone
 * `%` is a delimiter, and any other `%` stays in the line and fails it
 * (@behaviour EN-RT-PERCENT-MIDLINE).
 */
export const EN_GCODE_SYNTAX: GcodeSyntax = Object.freeze({
  keepInvalidChars: true,
  signChars: '-.+',
  exponentIsWord: true,
  lonePercentIsDelimiter: true,
});

/**
 * Defaults after an EEPROM erase. Values marked "settings_default.h" are
 * @cite EN settings/settings_default.h at the line given; the others are
 * model placeholders with no safety claim (STATUS.md, model limits).
 */
export const EN_DEFAULTS: Readonly<Record<string, SettingValue>> = Object.freeze({
  jv: 3, // :71
  js: 1, // :72 strict
  rxm: 1, // :74 line mode
  ex: 1, // :75 XON/XOFF
  sv: 1, // :79 filtered
  si: 250, // :81
  qv: 0, // :88
  sl: 0, // :48
  mt: 2, // :61
  xvm: 800, // :156
  xfr: 800, // :157
  xtn: 0, // :158
  xtm: 150, // :159
  yvm: 800, // :171
  yfr: 800, // :172
  ytn: 0, // :173
  ytm: 150, // :174
  zvm: 800, // :186
  zfr: 800, // :187
  ztn: 0, // :188
  ztm: 75, // :189
  // Axis modes and rotary radii (@behaviour EN-AXIS-MODES): A is a radius axis, B and C are disabled
  xam: 1, // :155 AXIS_STANDARD
  yam: 1, // :170
  zam: 1, // :185
  aam: 3, // :201 AXIS_RADIUS
  atn: -1, // :204
  atm: -1, // :205 "same number means infinite"
  ara: 1.25 / (2 * Math.PI), // :209 M1_TRAVEL_PER_REV/(2*M_PI), M1_TRAVEL_PER_REV 1.25 (:107)
  bam: 0, // :217 AXIS_DISABLED
  btn: -1, // :220
  btm: -1, // :221
  bra: 1, // :225
  cam: 0, // :233 AXIS_DISABLED
  ctn: -1, // :236
  ctm: -1, // :237
  cra: 1, // :241
  // Motor map and drive settings (settings_default.h:105-134): motors 1-4 drive X, Y, Z and A
  '1ma': 0, // :105 AXIS_X
  '1sa': 1.8, // :106
  '1tr': 1.25, // :107
  '1mi': 8, // :108
  '1po': 0, // :109
  '1pm': 2, // :110 MOTOR_POWER_MODE = MOTOR_POWERED_IN_CYCLE (:63; stepper.h:266-269)
  '2ma': 1, // :113 AXIS_Y
  '2sa': 1.8, // :114
  '2tr': 1.25, // :115
  '2mi': 8, // :116
  '2po': 0, // :117
  '2pm': 2, // :118
  '3ma': 2, // :121 AXIS_Z
  '3sa': 1.8, // :122
  '3tr': 1.25, // :123
  '3mi': 8, // :124
  '3po': 0, // :125
  '3pm': 2, // :126
  '4ma': 3, // :129 AXIS_A
  '4sa': 1.8, // :130
  '4tr': 360, // :131
  '4mi': 8, // :132
  '4po': 0, // :133
  '4pm': 2, // :134
  // 450.01–450.07 settings_default.h: X rapid / motor 1 travel per rev × 360.
  avm: 230400,
  afr: 230400,
  ej: 1, // placeholder (JSON mode)
  spep: 1, // active-high (PN §12.2)
  spdp: 0, // placeholder
  prbp: 0, // placeholder
  os: 0, // session-only optional stop off (PN §9.2)
});

/** The default status report list (@cite EN settings/settings_default.h:84). */
export const SR_DEFAULTS = ['line', 'posx', 'posy', 'posz', 'posa', 'feed', 'vel', 'unit', 'coor', 'dist', 'admo', 'frmo', 'momo', 'stat'] as const;

export type MachineState = 'initializing' | 'ready' | 'alarm' | 'programStop' | 'programEnd' | 'cycle' | 'shutdown' | 'panic';
export type CycleState = 'off' | 'machining' | 'probe';
export type MotionState = 'stop' | 'run' | 'hold';

export interface PoolLine {
  readonly text: string;
  readonly kind: 'ctrl' | 'data';
  readonly overflow: boolean;
  state: 'full' | 'processing' | 'fragment';
}

export type GetsResult = 'EAGAIN' | 'EOL' | 'DAMAGED' | 'OVERFLOW';
export type ReadResult = { readonly line: string; readonly overflow: boolean } | 'damaged' | null;

export interface GcodeModel {
  units: 'mm' | 'in';
  distance: 'abs' | 'inc';
  arcDistance: 'abs' | 'inc';
  plane: 17 | 18 | 19;
  coord: number; // 54..59
  motionMode: MotionMode;
  feed: number; // mm/min
  spindleSpeed: number;
  tool: number;
  linenum: number;
  /** cm.gmx.position: where the last queued move ends, machine coordinates. */
  position: Vec;
  g28: Vec;
  g30: Vec;
  g92: Vec;
  g92Enabled: boolean;
  /** cm.gmx.tool_offset: G43.1, kept until G49 or a reset. X, Y and Z only (LIM-EN-TOOL-LENGTH). */
  toolOffset: Vec;
  /** cm.gm.work_offset after M2 or M30: still the last cut's, until the next block captures it again. */
  endOffset: Vec | null;
  /** The block the last G54..G59 or G92 was queued behind; null when the planner was empty. */
  offsetBehind: Block | null;
}

export const ALL_AXES_UNHOMED = (): boolean[] => [false, false, false, false, false, false];

export function EN_FRESH_GCODE(): GcodeModel {
  return {
    units: 'mm',
    distance: 'abs',
    arcDistance: 'inc',
    plane: 17,
    coord: 54,
    motionMode: 'cancel', // never start a machine in a motion mode (@cite EN canonical_machine.c:669)
    feed: 0,
    spindleSpeed: 0,
    tool: 0,
    linenum: 0,
    position: zeroVec(),
    g28: zeroVec(), g30: zeroVec(),
    g92: zeroVec(),
    g92Enabled: false,
    toolOffset: zeroVec(),
    endOffset: null,
    offsetBehind: null,
  };
}

/** `_classify_line()` (@cite EN xio.c:698-710): control lines may run while the planner is full. */
export function classifyLine(line: string): 'ctrl' | 'data' {
  let s = line.replace(/^[\x01-\x20\x7f]+/, '');
  if (s === '') return 'ctrl';
  if (s[0] === '?' && s.length > 1) s = s.slice(1);
  if (s[0] === '{') return jsonWrapsGcode(s) ? 'data' : 'ctrl';
  return '$?!~%Hh'.includes(s[0] as string) ? 'ctrl' : 'data';
}

/** `_json_wraps_gcode()` (@cite EN xio.c:640-692), simplified to its top-level `gc` / `txt` test. */
function jsonWrapsGcode(line: string): boolean {
  const parsed = parseHostJson(line);
  if (!parsed.ok) return false;
  return parsed.pairs.some(([k, v]) => (k === 'gc' && v !== null) || (k === 'txt' && typeof v === 'string' && v.startsWith('{')));
}

/** `_scan_tid()` (@cite EN json_parser.c:107-157): a top-level `tid` with a plain uint32 value. */
export function scanTid(line: string): number | undefined {
  const parsed = parseHostJson(line);
  if (!parsed.ok) return undefined;
  for (const [k, v] of parsed.pairs) {
    if (k === 'tid' && typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffffff) return v;
  }
  return undefined;
}

export function echo(v: HostValue): OutValue {
  return typeof v === 'object' && v !== null ? null : v;
}

/** `_arc_sweeps()` (@cite EN plan_arc.c:599-608). */
export function arcSweeps(p: ArcPath, angle: number): boolean {
  const travel = Math.abs(p.sweep);
  if (travel >= 2 * Math.PI) return true;
  const low = p.sweep >= 0 ? p.theta : p.theta + p.sweep;
  let d = angle - low;
  while (d < 0) d += 2 * Math.PI;
  while (d >= 2 * Math.PI) d -= 2 * Math.PI;
  return d <= travel;
}

/** Model the EN release independently so the fake transport shares no worker code. */
export function edge45007OrLater(fb = FW_BUILD): boolean {
  return Number.isFinite(fb) && Math.round(fb * 100) >= 45007;
}

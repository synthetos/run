/** Firmware constants and defaults for the 440.21 model. */
import '../marker.ts';
import type { GcodeSyntax } from './gcode.ts';
import { zeroVec, type Vec } from './motion.ts';
import type { SettingValue } from './settings.ts';
import { TG_TABLE, statusCode } from './table.ts';

export const T = TG_TABLE;
export const ST = (name: string): number => statusCode(T, name);

export const CHAR = { RESET: 0x18, FEEDHOLD: 0x21, FLUSH: 0x25, CYCLE_START: 0x7e, XON: 0x11, XOFF: 0x13, CR: 0x0d, LF: 0x0a } as const;

/** RX_BUFFER_SIZE / TX_BUFFER_SIZE (@cite TG xio/xio_usart.h:54-55). */
export const RX_BUFFER_SIZE = 254;
export const TX_CAPACITY = 254 - 2;
/** XOFF above 80 %, XON below 10 % (@cite TG xio/xio_usart.h:68-69). */
export const XOFF_HI = RX_BUFFER_SIZE * 0.8;
export const XOFF_LO = RX_BUFFER_SIZE * 0.1;
/** INPUT_BUFFER_LEN: longest line read (@cite TG controller.h:35). */
export const INPUT_BUFFER_LEN = 255;
/** @cite TG planner.h:103-104 */
export const PLANNER_POOL = 32;
/** JV_MESSAGES: the lowest jv that echoes messages (@cite TG json_parser.h:48, json_parser.c:576). */
export const JV_MESSAGES = 2;
export const PLANNER_HEADROOM = 4;
/** hw_hard_reset(): the watchdog at WDTO_15MS (@cite TG hardware.c:161-167). */
export const WATCHDOG_RESET_MS = 15;

export const HOLD = { OFF: 0, SYNC: 1, PLAN: 2, DECEL: 3, HOLD: 4, END_HOLD: 5 } as const;

/** Identity (@cite TG tinyg.h:48-53). */
export const FW_BUILD = 440.21;
export const FW_VERSION = 0.97;
export const HW_PLATFORM = 1;
export const HW_VERSION = 8;

/** TG G-code syntax: invalid characters are deleted (E161 unfixed, @behaviour TG-GCODE-DROP-INVALID), `E` may be an exponent (E159 unfixed). */
export const TG_GCODE_SYNTAX: GcodeSyntax = Object.freeze({
  keepInvalidChars: false,
  signChars: '-.',
  exponentIsWord: false,
  lonePercentIsDelimiter: false,
});

/** Defaults: "settings" lines are @cite TG settings.h / settings/settings_default.h; others are model placeholders. */
export const TG_DEFAULTS: Readonly<Record<string, SettingValue>> = Object.freeze({
  jv: 2, // settings.h:61 JV_MESSAGES
  js: 1, // settings.h:62 strict
  ex: 1, // settings.h:84 XON/XOFF
  sv: 1, // settings.h:65 filtered
  si: 500, // settings.h:67
  qv: 0, // settings.h:72
  sl: 0, // settings.h:45
  mt: 2, // placeholder
  xvm: 800, // settings_default.h:103
  xfr: 800, // settings_default.h:104
  xtn: 0, // placeholder
  xtm: 150, // settings_default.h:106
  yvm: 800, // placeholder
  yfr: 800, // placeholder
  ytn: 0, // placeholder
  ytm: 150, // settings_default.h:121
  zvm: 800, // placeholder
  zfr: 800, // placeholder
  ztn: 0, // placeholder
  ztm: 75, // settings_default.h:136
  // Axis modes and rotary radii (@behaviour TG-AXIS-MODES): A is a radius axis, B and C are disabled
  xam: 1, // settings_default.h:102 AXIS_STANDARD
  yam: 1, // settings_default.h:117
  zam: 1, // settings_default.h:132
  aam: 3, // settings_default.h:148 AXIS_RADIUS
  atn: -1, // settings_default.h:151
  atm: -1, // settings_default.h:152 "same number means infinite"
  ara: 1.25 / (2 * 3.14159628), // settings_default.h:156 M1_TRAVEL_PER_REV/(2*3.14159628), M1_TRAVEL_PER_REV 1.25 (:54)
  bam: 0, // settings_default.h:164 AXIS_DISABLED
  btn: -1, // settings_default.h:167
  btm: -1, // settings_default.h:168
  bra: 1, // settings_default.h:172
  cam: 0, // settings_default.h:180 AXIS_DISABLED
  ctn: -1, // settings_default.h:183
  ctm: -1, // settings_default.h:184
  cra: 1, // settings_default.h:188
  avm: 800, // placeholder
  afr: 800, // placeholder
  ej: 1, // placeholder
});

/** Default status report list (@cite TG settings.h:68). */
export const SR_DEFAULTS = ['posx', 'posy', 'posz', 'posa', 'feed', 'vel', 'unit', 'coor', 'dist', 'frmo', 'stat'] as const;

export type MachineState = 'initializing' | 'ready' | 'alarm' | 'programStop' | 'programEnd' | 'cycle' | 'shutdown';
export type MotionMode = 'g0' | 'g1' | 'g2' | 'g3' | 'cancel';

export interface GcodeModel {
  units: 'mm' | 'in';
  distance: 'abs' | 'inc';
  plane: 17 | 18 | 19;
  coord: number;
  motionMode: MotionMode;
  feed: number;
  tool: number;
  linenum: number;
  position: Vec;
}

export const fresh = (): GcodeModel => ({ units: 'mm', distance: 'abs', plane: 17, coord: 54, motionMode: 'cancel', feed: 0, tool: 0, linenum: 0, position: zeroVec() });
export const unhomed = (): boolean[] => [false, false, false, false, false, false];

/** `compute_checksum()` (@cite TG util.c:255-266): Java-style 31× hash of the string, mod 9999. */
export function checksum440(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) >>> 0;
  return h % 9999;
}

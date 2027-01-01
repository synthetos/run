/** Word parsing and modal group checks for the edge-next model. */
import '../marker.ts';
import { parseM } from './parseM.ts';
import type { GcodeInput, MotionMode } from './gcodeInput.ts';
import { ModelGapError } from './common.ts';
import { normalizeBlock, readWords, type Word } from './gcode.ts';
import { isAlarmed, clear } from './edgeMachine.ts';
import { executeBlock } from './edgeExecute.ts';
import { ST, TOOL_MAX, FW_BUILD, EN_GCODE_SYNTAX } from './edgeDefinitions.ts';
import type { EdgeState } from './edgeState.ts';

// G-code
// =====================================================================

/** `gc_gcode_parser()` (@cite EN gcode_parser.c:58-89). */
export function gcodeParser(board: EdgeState, line: string): number {
  const norm = normalizeBlock(line, EN_GCODE_SYNTAX);
  if (norm.block === '') return 0;
  parseClear(board, norm.block);
  const alarmed = isAlarmed(board);
  if (alarmed !== 0) return alarmed;
  if (norm.blockDelete) return ST('NOOP');
  const words = readWords(norm.block, EN_GCODE_SYNTAX);
  // @behaviour EN-CONNECT-S-PRECHECK: S has no numeric value (@cite EN gcode_parser.c:215-239).
  if (!words.ok) return ST(words.status);
  return parseAndExecute(board, words.words, norm.block);
}

/**
 * `_parse_clear()`: only a standalone M2, M02, M30 (optionally after N<k>)
 * clears ALARM (@cite EN gcode_parser.c:193-206). @behaviour EN-M2-CLEARS-ALARM
 */
function parseClear(board: EdgeState, block: string): void {
  if (board.machine !== 'alarm') return;
  let s = block;
  if (s.startsWith('N')) {
    const m = /^N(\d+)/.exec(s);
    if (m === null) return;
    s = s.slice(m[0].length);
  }
  if (s === 'M2' || s === 'M02' || s === 'M30') clear(board);
}

/** `_parse_gcode_block()` + `_validate_gcode_block()` + `_execute_gcode_block()` (@cite EN gcode_parser.c:292-724). */
function parseAndExecute(board: EdgeState, words: readonly Word[], block: string): number {
  const g: GcodeInput = { target: [undefined, undefined, undefined, undefined, undefined, undefined], offsets: [undefined, undefined, undefined] };
  const modal = new Set<string>();
  const setModal = (group: string): boolean => {
    if (modal.has(group)) return false;
    modal.add(group);
    return true;
  };
  for (const w of words) {
    let status: number;
    if (w.letter === 'G') status = parseG(w, g, setModal);
    else if (w.letter === 'M') status = parseM(w, { g, block, setModal, fb: board.options.build?.fb ?? FW_BUILD });
    else status = parseParameter(w, g);
    if (status !== 0) return status;
  }
  return executeBlock(board, g);
}

type SetModal = (group: string) => boolean;

function parseG(w: Word, g: GcodeInput, setModal: SetModal): number {
  const v = w.value;
  if (!(v >= 0 && v <= 999)) return ST('GCODE_COMMAND_UNSUPPORTED');
  const int = Math.trunc(v);
  const sub = Math.round((v - int) * 10);
  if (w.decimals > 1 || (w.decimals === 1 && ![28, 30, 38, 43, 61, 90, 91, 92].includes(int))) return ST('GCODE_COMMAND_UNSUPPORTED'); // E150
  const code = w.decimals === 1 ? `${int}.${sub}` : `${int}`;
  return parseMotionMode(code, g, setModal);
}

function parseMotionMode(code: string, g: GcodeInput, setModal: SetModal): number {
  const motion: Record<string, MotionMode> = { '0': 'g0', '1': 'g1', '2': 'g2', '3': 'g3' };
  if (code in motion) {
    if (!setModal('G1')) return ST('GCODE_MODAL_GROUP_VIOLATION');
    g.motion = motion[code] as MotionMode;
  } else if (code === '4') {
    if (g.nextAction !== undefined) return ST('GCODE_MODAL_GROUP_VIOLATION');
    g.nextAction = 'dwell';
  } else if (code === '17' || code === '18' || code === '19') {
    if (!setModal('G2')) return ST('GCODE_MODAL_GROUP_VIOLATION');
    g.plane = Number(code) as 17 | 18 | 19;
  } else if (code === '20' || code === '21') {
    if (!setModal('G6')) return ST('GCODE_MODAL_GROUP_VIOLATION');
    g.units = code === '20' ? 'in' : 'mm';
  } else return parseCoordinates(code, g, setModal);
  return 0;
}

function parseCoordinates(code: string, g: GcodeInput, setModal: SetModal): number {
  if (['40', '61', '61.1', '64', '94'].includes(code)) {
    // modal state the coarse model does not act on (cutter comp off, path control, feed mode G94)
  } else if (code === '53') {
    g.absoluteOverride = true;
  } else if (['54', '55', '56', '57', '58', '59'].includes(code)) {
    if (!setModal('G12')) return ST('GCODE_MODAL_GROUP_VIOLATION');
    g.coord = Number(code);
  } else if (code === '80') {
    g.cancel = true;
  } else if (code === '90' || code === '91') {
    if (!setModal('G3')) return ST('GCODE_MODAL_GROUP_VIOLATION');
    g.distance = code === '90' ? 'abs' : 'inc';
  } else if (code === '90.1' || code === '91.1') {
    if (g.arcDistance !== undefined) return ST('GCODE_MODAL_GROUP_VIOLATION');
    g.arcDistance = code === '90.1' ? 'abs' : 'inc';
  } else return parseAction(code, g);
  return 0;
}

function parseAction(code: string, g: GcodeInput): number {
  if (code === '92') {
    if (g.nextAction !== undefined) return ST('GCODE_MODAL_GROUP_VIOLATION');
    g.nextAction = 'setOrigin';
  } else if (code === '92.1') {
    if (g.nextAction !== undefined) return ST('GCODE_MODAL_GROUP_VIOLATION');
    g.nextAction = 'resetOrigin';
  } else if (code === '10') {
    // G10 L2 / L20 Pn: set a coordinate system's offset (model limit LIM-EN-G10)
    if (g.nextAction !== undefined) return ST('GCODE_MODAL_GROUP_VIOLATION');
    g.nextAction = 'setCoord';
  } else if (code === '28.2' || code === '28.3') {
    if (g.nextAction !== undefined) return ST('GCODE_MODAL_GROUP_VIOLATION');
    g.nextAction = code === '28.2' ? 'homing' : 'setAbsoluteOrigin';
  } else if (code === '38.2') {
    if (g.nextAction !== undefined) return ST('GCODE_MODAL_GROUP_VIOLATION');
    g.nextAction = 'probe';
  } else return parseStored(code, g);
  return 0;
}

function parseStored(code: string, g: GcodeInput): number {
  if (code === '28' || code === '28.1' || code === '30' || code === '30.1') {
    if (g.nextAction !== undefined) return ST('GCODE_MODAL_GROUP_VIOLATION');
    g.nextAction = code;
  } else if (code === '43.1' || code === '49') {
    if (g.toolLength !== undefined) return ST('GCODE_MODAL_GROUP_VIOLATION');
    g.toolLength = code === '49' ? 'cancel' : 'set';
  } else if (['28.4', '92.2', '92.3', '93'].includes(code)) {
    throw new ModelGapError(`edge-next G${code}`);
  } else {
    return ST('GCODE_COMMAND_UNSUPPORTED');
  }
  return 0;
}

function parseParameter(w: Word, g: GcodeInput): number {
  const v = w.value;
  switch (w.letter) {
    case 'T':
      if (!(v >= 0) || v > TOOL_MAX || v !== Math.trunc(v)) return ST('T_WORD_IS_INVALID'); // E154
      g.tool = v;
      return 0;
    case 'F':
      if (!(v >= 0)) return ST('INPUT_LESS_THAN_MIN_VALUE');
      g.feed = v;
      return 0;
    case 'P':
      g.p = v;
      return 0;
    case 'S':
      if (!(v >= 0)) return ST('S_WORD_IS_INVALID');
      g.s = v;
      return 0;
    default: return parseGeometry(w, g);
  }
}

function parseGeometry(w: Word, g: GcodeInput): number {
  const v = w.value;
  if (['X', 'Y', 'Z', 'A', 'B', 'C'].includes(w.letter)) {
    g.target['XYZABC'.indexOf(w.letter)] = v;
    return 0;
  }
  switch (w.letter) {
    case 'I':
    case 'J':
    case 'K':
      g.offsets['IJK'.indexOf(w.letter)] = v;
      return 0;
    case 'L':
      if (!(v >= 0) || v > 255 || v !== Math.trunc(v)) return ST('L_WORD_IS_INVALID');
      g.l = v;
      return 0;
    case 'R':
      throw new ModelGapError('edge-next arc radius (R) format');
    case 'N':
      g.linenum = v;
      return 0;
    default:
      return ST('GCODE_COMMAND_UNSUPPORTED'); // an error for this block, not an alarm (E042)
  }
}

/** G-code parsing and execution for the 440.21 model. */
import '../marker.ts';
import { ModelGapError } from './common.ts';
import { normalizeBlock, readWords, type Word } from './gcode.ts';
import { programFinalize, queueBlock, queueCommand } from './tgMachine.ts';
import { straight, arc } from './tgMoves.ts';
import { ST, TG_GCODE_SYNTAX, type MotionMode, type GcodeModel } from './tgDefinitions.ts';
import type { TgState } from './tgState.ts';

// ---------------------------------------------------------------- G-code

/** `gc_gcode_parser()` (@cite TG gcode_parser.c:53-79): an alarmed machine refuses every block with 203. */
export function gcodeParser(board: TgState, line: string): number {
  if (board.machine === 'alarm') return ST('MACHINE_ALARMED');
  const norm = normalizeBlock(line, TG_GCODE_SYNTAX);
  if (norm.blockDelete) return ST('NOOP');
  if (norm.block === '') return 0;
  const words = readWords(norm.block, TG_GCODE_SYNTAX);
  if (!words.ok) return ST(words.status);
  return execute(board, words.words);
}

function execute(board: TgState, words: readonly Word[]): number {
  const block: ParsedBlock = {
    target: [undefined, undefined, undefined, undefined, undefined, undefined],
    ij: [undefined, undefined], dwell: false, p: 0, rotations: 0,
  };
  for (const w of words) {
    const status = parseWord(board, block, w);
    if (status !== 0) return status;
  }
  const gm = board.gm;
  const { feed, spindle, dwell, p, units, motion, flow } = block;
  // @behaviour TG-FEED-UNITS-ORDER: cm_set_feed_rate() runs before cm_set_units_mode(), and _to_millimeters()
  // reads the model's units, so F in a block that also changes G20/G21 is in the PREVIOUS units
  // (@cite TG gcode_parser.c:455, :474; canonical_machine.c:940-948; canonical_machine.h:47)
  if (feed !== undefined) gm.feed = feed * (gm.units === 'in' ? 25.4 : 1);
  if (spindle !== undefined) {
    const mode = spindle;
    queueCommand(board, `spindle ${mode}`, () => {
      board.spindle = mode; // no output inhibit on 440.21 (@behaviour TG-SPINDLE-NOT-INHIBITED)
    });
  }
  if (dwell) queueBlock(board, { kind: 'dwell', ms: p * 1000, line: gm.linenum });
  if (units !== undefined) gm.units = units;
  if (motion !== undefined) gm.motionMode = motion;
  const status = runMotion(board, block);
  if (status !== 0) return status;
  if (flow !== undefined) {
    // @behaviour TG-M0-NO-PAUSE: M0/M1/M60 only queue a finalize; the next move runs without `~` (@cite TG canonical_machine.c:1396-1412)
    const state = flow === 'stop' ? 'programStop' : 'programEnd';
    queueCommand(board, `program ${flow}`, () => programFinalize(board, state));
  }
  return 0;
}

function runMotion(board: TgState, block: ParsedBlock): number {
  const gm = board.gm;
  const { dwell, target, ij, rotations } = block;
  const hasAxes = target.some((t) => t !== undefined);
  if (gm.motionMode === 'g2' || gm.motionMode === 'g3') {
    // Every block in G2/G3 mode with no next action runs cm_arc_feed() (@cite TG gcode_parser.c:253, :504-514)
    if (!dwell) {
      const status = arc(board, target, ij, rotations);
      if (status !== 0) return status;
    }
  } else if (hasAxes) {
    const status = gm.motionMode === 'g0' || gm.motionMode === 'g1' ? straight(board, target, gm.motionMode === 'g0') : ST('GCODE_AXIS_IS_MISSING');
    if (status !== 0) return status;
  }
  return 0;
}

interface ParsedBlock {
  target: (number | undefined)[];
  ij: (number | undefined)[];
  motion?: MotionMode | undefined;
  dwell: boolean;
  p: number;
  feed?: number;
  units?: 'mm' | 'in';
  rotations: number;
  flow?: 'stop' | 'end';
  spindle?: 'cw' | 'ccw' | 'off';
}

function parseG(gm: GcodeModel, block: ParsedBlock, v: number): number {
  // @behaviour TG-DOTTED-CODES: `switch((uint8_t)value)`: a decimal is dropped unless the code reads
  // a sub-code, so G59.1 runs as G59 (@cite TG gcode_parser.c:258-259; E150 unfixed)
  const int = Math.trunc(v) & 0xff;
  const point = Math.round((v - Math.trunc(v)) * 10);
  if (int <= 3) block.motion = (['g0', 'g1', 'g2', 'g3'] as const)[int];
  else if (int === 4) block.dwell = true;
  else if ([17, 18, 19].includes(int)) gm.plane = int as 17 | 18 | 19;
  else if ([20, 21].includes(int)) block.units = int === 20 ? 'in' : 'mm'; // executed after F (below)
  else if (([90, 91].includes(int)) && point === 0) gm.distance = int === 90 ? 'abs' : 'inc';
  else if ([40, 49, 61, 64, 94].includes(int)) {
    // modal state the coarse model does not act on
  } else if (int === 80) block.motion = 'cancel';
  else if (int >= 54 && int <= 59) gm.coord = int;
  else if ([10, 28, 30, 38, 43, 53, 90, 91, 92, 93].includes(int)) throw new ModelGapError(`440.21 G${v}`);
  else return ST('GCODE_COMMAND_UNSUPPORTED');
  return 0;
}

function parseMCode(board: TgState, block: ParsedBlock, v: number): number {
  const int = Math.trunc(v) & 0xffff; // `switch((uint16_t)value)`: M3.1 runs as M3 (@cite TG gcode_parser.c:351-352)
  if ([0, 1, 60].includes(int)) block.flow = 'stop';
  else if ([2, 30].includes(int)) block.flow = 'end';
  else if ([3, 4, 5].includes(int)) block.spindle = int === 3 ? 'cw' : int === 4 ? 'ccw' : 'off';
  else if (int === 6 || (int >= 48 && int <= 51)) {
    // M6 stores the tool only (PN §9.3); M48-M51 set override flags nothing uses (PN §9.3 "ignored")
  } else if ([7, 8, 9].includes(int)) {
    const on = int !== 9;
    const mist = int === 7;
    queueCommand(board, 'coolant', () => {
      if (!on) {
        board.mist = false;
        board.flood = false;
      } else if (mist) board.mist = true;
      else board.flood = true;
    });
  } else if ([114, 115, 201, 400].includes(int)) throw new ModelGapError(`440.21 M${int}`);
  else return ST('MCODE_COMMAND_UNSUPPORTED');
  return 0;
}

function parseWord(board: TgState, block: ParsedBlock, w: Word): number {
  const gm = board.gm;
  const v = w.value;
  switch (w.letter) {
    case 'G': return parseG(gm, block, v);
    case 'M': return parseMCode(board, block, v);
    case 'F':
      block.feed = v;
      return 0;
    case 'P':
      block.p = v;
      block.rotations = Math.floor(Math.abs(v)); // arc.rotations = floor(fabs(cm.gn.parameter)) (@cite TG plan_arc.c:158)
      return 0;
    case 'T':
      gm.tool = Math.trunc(v) & 0xff; // `(uint8_t)trunc(value)`: T256 is tool 0 (@cite TG gcode_parser.c:382; E154)
      return 0;
    case 'S':
      return 0;
    case 'N':
      gm.linenum = v;
      return 0;
    case 'L':
      return 0; // `case 'L': break;` (@cite TG gcode_parser.c:400)
    default: return parseAxis(block, w);
  }
}

function parseAxis(block: ParsedBlock, w: Word): number {
  const v = w.value;
  switch (w.letter) {
    case 'X':
    case 'Y':
    case 'Z':
    case 'A':
    case 'B':
    case 'C':
      block.target['XYZABC'.indexOf(w.letter)] = v;
      return 0;
    case 'I':
    case 'J':
      block.ij['IJ'.indexOf(w.letter)] = v;
      return 0;
    case 'K':
    case 'R':
      throw new ModelGapError(`440.21 ${w.letter} word`);
    default:
      return ST('GCODE_COMMAND_UNSUPPORTED');
  }
}

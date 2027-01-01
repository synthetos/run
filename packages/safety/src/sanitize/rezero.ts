/**
 * The offsets the board reported after a Z zero at a tool change, in force from the tool-change line on (SAFETY H74).
 *
 * The lines before it ran with the offsets read at Start, so the model keeps those up to there: a G92 of the file is
 * worked out from them. From the change on it counts with what the board has, the G92 shift included.
 *
 * It also watches whether the zero still stands for the same height when the file next cuts by it: the saved offset of
 * its system, the G92 shift and the tool length together. A G92.1, a G43.1, a G49 or a G10 after the change can put that
 * cut off by the difference. A G92 with a Z word is different: there the file sets Z itself, for as long as that shift
 * is in force. At a later change where Z is not zeroed again the watch goes on (`resumed`); a tool length or a saved
 * offset that the file sets after that one belongs to the new tool, and is not counted (fileZero.ts).
 */
import type { LineAnalysis } from './analyze.ts';
import type { ModelContext } from './analyze/context.ts';
import { reportedUnc } from './analyze/initialize.ts';
import { g92Part, setG92, shift } from './analyze/offsets.ts';
import { posFrom } from './analyze/positions.ts';
import { SAME, type FileZero } from './fileZero.ts';
import { canonicalCode, type Word } from './lex.ts';
import type { OffsetsAtChange, Wcs, ZeroLost } from './types.ts';
import { AXES } from './types.ts';

type Part = ZeroLost['by'];
/** The parts of the height of a zero, mm; NaN, which equals nothing, when one is not known. */
type Parts = Readonly<Record<Part, number>>;
const PARTS: readonly Part[] = ['offset', 'shift', 'tool'];
const SHIFTS: ReadonlySet<string | undefined> = new Set(['G92', 'G92.1', 'G92.2', 'G92.3']);

export class Rezero {
  /** The line that changes the height of the zero before a cut that needs it, or null. */
  lost: ZeroLost | null = null;
  readonly #at: OffsetsAtChange | undefined;
  #watching = false;
  /** The height of the zero as it was set, and after the last line. */
  #zero!: Parts;
  #last!: Parts;
  /** The last line that changed each part. */
  readonly #lines = new Map<Part, number>();
  /** The shift the board keeps, in force or not, is one the file made for Z after the change. */
  #own = false;

  /** Without offsets (every check but the one after a zero) it does nothing. */
  constructor(at: OffsetsAtChange | undefined) {
    this.#at = at;
  }

  /** Before a line is analysed: at the tool change, puts the reported offsets in. */
  enter(model: ModelContext, line: number): void {
    if (this.#at === undefined || line !== this.#at.line) return;
    applyReported(model, this.#at);
    // Resume takes X and Y back to where the job stopped, and A is not jogged there. Z stays where the user put it.
    model._zJogged = true;
    this.#zero = this.#last = partsOf(model, this.#at.system);
    this.#watching = true;
  }

  /** After a line that goes out: up to the tool change after the one the job resumes at, which is checked on its own. */
  follow(model: ModelContext, { line, words, file }: Followed, analysis: LineAnalysis): void {
    if (!this.#watching) return;
    const at = this.#at as OffsetsAtChange;
    if (analysis.toolChange && line > (at.resumed ?? at.line)) {
      this.#watching = false;
      return;
    }
    this.#note(partsOf(model, at.system), line, words);
    if (analysis.zSystem !== at.system || (this.#own && model.g92Active === true)) return;
    const ofNewTool = at.resumed !== undefined && line >= at.resumed
      ? { offset: file.setsOffset(at.system), shift: false, tool: file.setsTool }
      : { offset: false, shift: false, tool: false };
    this.lost = this.#moved(PARTS.filter((part) => !ofNewTool[part]));
    this.#watching = this.lost === null;
  }

  #note(now: Parts, line: number, words: readonly Word[]): void {
    const codes = words.map(canonicalCode);
    // Only the plain G92 reads a Z word; G92.1 forgets the shift, G92.2 and G92.3 switch it off and on.
    if (codes.includes('G92.1')) this.#own = false;
    else if (codes.includes('G92') && words.some((w) => w.letter === 'Z')) this.#own = true;
    for (const part of PARTS) {
      if (!Object.is(now[part], this.#last[part]) ||(part === 'shift' && codes.some((code) => SHIFTS.has(code)))) this.#lines.set(part, line);
    }
    this.#last = now;
  }

  /** The last line that moved the zero by way of `parts`, or null when they leave it at the same height. */
  #moved(parts: readonly Part[]): ZeroLost | null {
    const moves = parts.flatMap((by) => {
      const line = this.#lines.get(by);
      return line === undefined ? [] : [{ by, line, mm: this.#last[by] - this.#zero[by] }];
    }).filter(({ mm }) => mm !== 0);
    if (Math.abs(moves.reduce((sum, { mm }) => sum + mm, 0)) < SAME) return null;
    const { line, by } = moves.reduce((last, move) => (move.line > last.line ? move : last));
    return { line, by };
  }
}

/** A line that goes out, and what the file has set itself up to it. */
interface Followed {
  readonly line: number;
  readonly words: readonly Word[];
  readonly file: FileZero;
}

function partsOf(model: ModelContext, system: Wcs): Parts {
  const mm = (part: number | null) => part ?? NaN;
  return { offset: mm(model.wcsOffsets[system].Z), shift: mm(g92Part(model, 'Z')), tool: mm(model.toolOffset.Z) };
}

function applyReported(model: ModelContext, { system, z, g92 }: OffsetsAtChange): void {
  // The board reports 0 while no G92 is in force; what it may still keep for G92.3 stays as modelled.
  const reported = posFrom(g92);
  const active = AXES.some((axis) => (reported[axis] ?? 0) !== 0);
  setG92(model, active, active ? reported : null, active ? reportedUnc(model, reported) : null);
  const before = model.wcsOffsets[system].Z;
  const beforeUnc = model.uWcs[system].Z;
  model.wcsOffsets[system].Z = z;
  model.uWcs[system].Z = reportedUnc(model, model.wcsOffsets[system]).Z;
  if (model.wcs === system) shift(model, 'Z', before === null ? null : before - z, beforeUnc + model.uWcs[system].Z);
}

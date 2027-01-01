/**
 * The offsets the board reported after a Z zero at a tool change, in force from the tool-change line on (SAFETY H74).
 *
 * The lines before it ran with the offsets read at Start, so the model keeps those up to there: a G92 of the file is
 * worked out from them. From the change on it counts with what the board has, the G92 shift included.
 *
 * It also watches whether the zero still stands for the same height when the file next cuts by it: the saved offset of
 * its system, the G92 shift and the tool length together. A G92.1, a G43.1, a G49 or a G10 after the change can put that
 * cut off by the difference. A G92 with a Z word is different: there the file sets Z itself, for as long as that shift
 * is in force. At a later change where Z is not zeroed again the watch goes on (`resumed`).
 */
import type { LineAnalysis } from './analyze.ts';
import type { ModelContext } from './analyze/context.ts';
import { reportedUnc } from './analyze/initialize.ts';
import { g92Part, setG92, shift } from './analyze/offsets.ts';
import { posFrom } from './analyze/positions.ts';
import { canonicalCode, type Word } from './lex.ts';
import type { OffsetsAtChange, Wcs, ZeroLost } from './types.ts';
import { AXES } from './types.ts';

/** Less than this is the rounding of what the board prints (three decimals), mm. */
const SAME = 0.001;
/** What can change the height of the zero. */
const CHANGES: ReadonlyMap<string | undefined, ZeroLost['by']> = new Map([
  ['G92', 'shift'], ['G92.1', 'shift'], ['G92.2', 'shift'], ['G92.3', 'shift'], ['G43.1', 'tool'], ['G49', 'tool'], ['G10', 'offset'],
]);

export class Rezero {
  /** The line that changes the height of the zero before a cut that needs it, or null. */
  lost: ZeroLost | null = null;
  readonly #at: OffsetsAtChange | undefined;
  #watching = false;
  /** Machine Z of the zero, as it was set. */
  #height = 0;
  /** The line after which the height is another one, or null while it is the same. */
  #changed: ZeroLost | null = null;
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
    this.#height = zeroHeight(model, this.#at.system);
    this.#watching = true;
  }

  /** After a line that goes out: up to the tool change after the one the job resumes at, which is checked on its own. */
  follow(model: ModelContext, line: number, words: readonly Word[], analysis: LineAnalysis): void {
    if (!this.#watching) return;
    const at = this.#at as OffsetsAtChange;
    if (analysis.toolChange && line > (at.resumed ?? at.line)) {
      this.#watching = false;
      return;
    }
    const codes = words.map(canonicalCode);
    const by = codes.map((code) => CHANGES.get(code)).find((found) => found !== undefined);
    if (by !== undefined) {
      // Only the plain G92 reads a Z word; G92.1 forgets the shift, G92.2 and G92.3 switch it off and on.
      if (codes.includes('G92.1')) this.#own = false;
      else if (codes.includes('G92') && words.some((w) => w.letter === 'Z')) this.#own = true;
      this.#compare(model, { line, by });
    }
    if (analysis.zSystem !== at.system || this.#changed === null) return;
    this.lost = this.#changed;
    this.#watching = false;
  }

  #compare(model: ModelContext, now: ZeroLost): void {
    const moved = zeroHeight(model, (this.#at as OffsetsAtChange).system) - this.#height;
    this.#changed = (this.#own && model.g92Active === true) || Math.abs(moved) < SAME ? null : now;
  }
}

/** Machine Z of the work zero of `system`; NaN, which equals nothing, when a part of it is not known. */
function zeroHeight(model: ModelContext, system: Wcs): number {
  return [model.wcsOffsets[system].Z, g92Part(model, 'Z'), model.toolOffset.Z].reduce<number>((sum, part) => sum + (part ?? NaN), 0);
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

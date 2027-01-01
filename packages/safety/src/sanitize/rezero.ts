/**
 * The offsets the board reported after a Z zero at a tool change, in force from the tool-change line on (SAFETY H74).
 *
 * The lines before it ran with the offsets read at Start, so the model keeps those up to there: a G92 of the file is
 * worked out from them. From the change on it counts with what the board has, the G92 shift included.
 *
 * It also watches whether that shift still holds when the file next cuts by the zero. A G92.1, G92.2 or G92.3 after the
 * change would put that cut off by the difference. A G92 with a Z word is different: there the file sets Z itself.
 */
import type { LineAnalysis } from './analyze.ts';
import type { ModelContext } from './analyze/context.ts';
import { reportedUnc } from './analyze/initialize.ts';
import { g92Part, setG92, shift } from './analyze/offsets.ts';
import { posFrom } from './analyze/positions.ts';
import { canonicalCode, type Word } from './lex.ts';
import type { OffsetsAtChange } from './types.ts';
import { AXES } from './types.ts';

/** Less than this is the rounding of what the board prints (three decimals), mm. */
const SAME = 0.001;
const G92_CODES: ReadonlySet<string | undefined> = new Set(['G92', 'G92.1', 'G92.2', 'G92.3']);

export class Rezero {
  /** The line that changes the shift before a cut that needs it, or null. */
  lost: number | null = null;
  readonly #at: OffsetsAtChange | undefined;
  #watching = false;
  /** The G92 shift of Z at the zero. */
  #shift = 0;
  /** The line after which the shift is another one, or null while it is the same. */
  #changed: number | null = null;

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
    this.#shift = g92Part(model, 'Z') as number;
    this.#watching = true;
  }

  /** After a line that goes out: up to the next tool change, which has a zero of its own. */
  follow(model: ModelContext, line: number, words: readonly Word[], analysis: LineAnalysis): void {
    if (!this.#watching) return;
    if (analysis.toolChange && line !== this.#at?.line) {
      this.#watching = false;
      return;
    }
    if (words.some((w) => G92_CODES.has(canonicalCode(w)))) this.#shifted(model, line, words);
    if (analysis.zSystem === null || this.#changed === null) return;
    this.lost = this.#changed;
    this.#watching = false;
  }

  #shifted(model: ModelContext, line: number, words: readonly Word[]): void {
    if (words.some((w) => w.letter === 'Z')) {
      this.#watching = false;
      return;
    }
    const now = g92Part(model, 'Z');
    this.#changed = now !== null && Math.abs(now - this.#shift) < SAME ? null : line;
  }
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

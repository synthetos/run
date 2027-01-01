/**
 * Where a file sets Z itself after a tool change (SAFETY H74): it changes the tool length, or writes the saved Z offset
 * of the system it then cuts in. A Z zero made by hand at that change would hold only up to that line.
 *
 * A line that leaves the tool length as it was at the change (a G49 with none in force) is not one. A G10 with Z always
 * is: whatever it writes, it takes the place of the zero.
 */
import type { LineAnalysis } from './analyze.ts';
import type { ModelContext } from './analyze/context.ts';
import { canonicalCode, type Word } from './lex.ts';
import { WCS_CODES, type Wcs, type ZeroSetByFile } from './types.ts';

/** Less than this is the rounding of what the board prints (three decimals), mm. */
export const SAME = 0.001;

export class FileZero {
  /** By the line of the tool change: the first line with which the file sets Z itself before a cut by it. */
  readonly found = new Map<number, ZeroSetByFile>();
  #change: number | null = null;
  /** The tool length in Z before the line, and at the change. */
  #before: number | null = null;
  #atChange: number | null = null;
  #tool: ZeroSetByFile | null = null;
  readonly #offsets = new Map<Wcs, ZeroSetByFile>();

  /** Before a line is analysed. */
  enter(model: ModelContext): void {
    this.#before = model.toolOffset.Z;
  }

  /** After a line that goes out. */
  follow(model: ModelContext, line: number, words: readonly Word[], { toolChange, zSystem }: LineAnalysis): void {
    if (toolChange) this.#begin(line);
    if (this.#change === null) return;
    const codes = words.map(canonicalCode);
    const tool = codes.find((code) => code === 'G43.1' || code === 'G49');
    if (tool !== undefined) this.#tool = this.#sameLength(model) ? null : this.#tool ?? { line, code: tool };
    if (codes.includes('G10')) this.#written(line, words);
    if (zSystem === null || this.found.has(this.#change)) return;
    const [first] = [this.#tool, this.#offsets.get(zSystem) ?? null].filter((by) => by !== null).sort((a, b) => a.line - b.line);
    if (first !== undefined) this.found.set(this.#change, first);
  }

  /** The file has set the tool length itself since the last change. */
  get setsTool(): boolean {
    return this.#tool !== null;
  }

  /** The file has written the Z offset of `system` itself since the last change. */
  setsOffset(system: Wcs): boolean {
    return this.#offsets.has(system);
  }

  #begin(line: number): void {
    this.#change = line;
    this.#atChange = this.#before;
    this.#tool = null;
    this.#offsets.clear();
  }

  #sameLength(model: ModelContext): boolean {
    const now = model.toolOffset.Z;
    return now !== null && this.#atChange !== null && Math.abs(now - this.#atChange) < SAME;
  }

  #written(line: number, words: readonly Word[]): void {
    // A G10 that goes out names its system with P1 to P6.
    const system = WCS_CODES[(words.find((w) => w.letter === 'P') as Word).value - 1] as Wcs;
    if (words.some((w) => w.letter === 'Z') && !this.#offsets.has(system)) this.#offsets.set(system, { line, code: 'G10' });
  }
}

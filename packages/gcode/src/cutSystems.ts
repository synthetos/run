/**
 * Which work systems (G54 to G59) a file cuts in: those in force on its feed moves (G1, G2, G3). A rapid does not
 * cut, and a G53 move is in machine coordinates. Until the file names one it cuts in whatever system the board is
 * in, `board`. The interpreter fills a `CutRecorder` as it steps.
 */
import type { Wcs } from '@synthetos/safety';

export interface FrameChange {
  readonly line: number;
  readonly code: 'G92' | 'G92.1' | 'G92.2' | 'G92.3' | 'G43.1';
}

export interface CutSystems {
  /** First change of the modelled temporary zero or tool offset, by file line. */
  readonly shift?: FrameChange;
  /** In the order the file first cuts in them. Empty when it never cuts. */
  readonly systems: readonly (Wcs | 'board')[];
  /**
   * False when the zero of a cut cannot be the board's of now: the file moves it first (G10 for that system, G92,
   * G92.3, G43.1), or cuts after a program end, in the board's default system.
   */
  readonly known: boolean;
  /** It cuts after taking an offset away (G92.1, G92.2, G49): the board's zero of now is right only without one. */
  readonly clears?: true;
  /** `known` is false only for a G92 or a G43.1 of the file's own: it moves on from the board's zero of now. */
  readonly moves?: true;
}

/** The two offsets that lie on top of every system. */
type Extra = 'g92' | 'tool';

export class CutRecorder {
  /** Null after a program end: the board's default system, which the file does not say. */
  #current: Wcs | 'board' | null = 'board';
  readonly #systems = new Set<Wcs | 'board'>();
  readonly #written = new Set<Wcs>();
  /** What the file did last to each extra offset; not in here: as the board has it. */
  readonly #extra = new Map<Extra, 'set' | 'stored' | 'off'>();
  readonly #own = new Set<Extra>();
  #known = true;
  #clears = false;
  /** A cut from a zero that is not the board's of now in any way. */
  #other = false;
  #shift?: FrameChange;

  /** The file sets an extra offset with its own numbers. */
  set(extra: Extra): void {
    this.#own.add(extra);
    this.#extra.set(extra, 'set');
  }

  /** The file takes a stored G92 up again. Unless it is the file's own, a preview does not know what the board has stored. */
  resume(): void {
    this.#extra.set('g92', this.#own.has('g92') ? 'set' : 'stored');
  }

  /** The file takes an extra offset away. */
  clear(extra: Extra): void {
    this.#extra.set(extra, 'off');
  }

  /** G92 for rotary axes only: it moves no cut, but it takes up X, Y and Z that the file had suspended. */
  rotaryG92(): void {
    if (this.#extra.get('g92') === 'off') this.resume();
  }

  /** The line changes the modelled zero or tool offset. */
  shifted(code: FrameChange['code'], line: number): void {
    this.#shift ??= { code, line };
  }

  /** The file names a system. */
  select(system: Wcs): void {
    this.#current = system;
  }

  /** The file writes a system's offset. */
  write(system: Wcs): void {
    this.#written.add(system);
  }

  /** M2 or M30. */
  end(): void {
    this.#current = null;
  }

  /** A feed move in work coordinates. */
  cut(): void {
    const system = this.#current;
    if (system !== null) this.#systems.add(system);
    if (system === null || (system === 'board' ? this.#written.size > 0 : this.#written.has(system))) this.#other = true;
    const extras = [...this.#extra.values()];
    if (extras.includes('stored')) this.#other = true;
    if (extras.includes('off')) this.#clears = true;
    if (this.#other || extras.includes('set')) this.#known = false;
  }

  finish(): CutSystems {
    const moves = !this.#known && !this.#other && !this.#clears;
    return { systems: [...this.#systems], known: this.#known, ...(this.#known && this.#clears ? { clears: true } : {}),
      ...(moves ? { moves } : {}), ...(this.#shift && { shift: this.#shift }) };
  }
}

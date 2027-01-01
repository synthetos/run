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
  /** False for cuts after a temporary frame or tool change, a write to their system, or an unknown program-end default. */
  readonly known: boolean;
}

export class CutRecorder {
  /** Null after a program end: the board's default system, which the file does not say. */
  #current: Wcs | 'board' | null = 'board';
  readonly #systems = new Set<Wcs | 'board'>();
  readonly #written = new Set<Wcs>();
  #known = true;
  #touched = false;
  #shift?: FrameChange;

  /** A preview cannot establish that the real board began with the same offsets.
   * Even an apparent no-op invalidates comparison for a subsequent cut. */
  touch(code: FrameChange['code'], line: number, changed: boolean): void {
    this.#touched = true;
    if (changed) this.#shift ??= { code, line };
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
    if (this.#touched || system === null || (system === 'board' ? this.#written.size > 0 : this.#written.has(system))) this.#known = false;
  }

  finish(): CutSystems {
    return { systems: [...this.#systems], known: this.#known, ...(this.#shift && { shift: this.#shift }) };
  }
}

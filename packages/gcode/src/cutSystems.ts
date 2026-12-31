/**
 * Which work systems (G54 to G59) a file cuts in: those in force on its feed moves (G1, G2, G3). A rapid does not
 * cut, and a G53 move is in machine coordinates. Until the file names one it cuts in whatever system the board is
 * in, `board`. The interpreter fills a `CutRecorder` as it steps.
 */
import type { Wcs } from '@synthetos/safety';

export interface CutSystems {
  /** In the order the file first cuts in them. Empty when it never cuts. */
  readonly systems: readonly (Wcs | 'board')[];
  /** False when the zero of a cut cannot be the board's of now: the file writes that system's offset before it (G10), or cuts after a program end, in the board's default system. */
  readonly known: boolean;
}

export class CutRecorder {
  /** Null after a program end: the board's default system, which the file does not say. */
  #current: Wcs | 'board' | null = 'board';
  readonly #systems = new Set<Wcs | 'board'>();
  readonly #written = new Set<Wcs>();
  #known = true;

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
    if (system === null || (system === 'board' ? this.#written.size > 0 : this.#written.has(system))) this.#known = false;
  }

  finish(): CutSystems {
    return { systems: [...this.#systems], known: this.#known };
  }
}

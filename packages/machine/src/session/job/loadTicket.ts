import type { ReadValue } from '../readTypes.ts';
import type { StartMode } from '../fileModes.ts';

/** Each new load has its own source, even after unload resets the numeric job id. */
export interface LoadSource {
  /**
   * The file text and the C22 answer, kept for the job's life: Start sanitises it again with the board's current
   * values (independent review 2026-11-03, R3). Never posted to the page (the snapshot carries a summary).
   */
  readonly source: { readonly text: string; readonly c22: boolean };
  readonly id: number;
  readonly name: string;
  /** FNV-1a of the file text, hex: the page checks it is the file it previewed. */
  readonly hash: string;
  readonly bytes: number;
  /** Last completed prep pass, keeping the printed axis groups with their own unit for re-zero. */
  readonly axisReadings?: Readonly<Record<string, ReadValue>> | undefined;
  /** Restore the receipt even when interrupted before the first prep answer. */
  readonly previousEnd?: 'done' | 'stopped' | 'failed' | undefined;
  /** Only an interrupted idle review may be submitted again automatically. */
  readonly retryCheck?: boolean;
  /** Each ticket's identity is a fresh generation, private to this session. */
  readonly check?: LoadTicket | undefined;
}

export type LoadTicket = Ticket & ({ readonly purpose: 'load' | 'modes' | 'start' } | {
  readonly purpose: 'resume';
  readonly spindleRestart: boolean;
});

interface Ticket {
  readonly epoch: number;
  readonly source: LoadSource['source'];
}

export interface LoadResult<Plan> {
  readonly type: 'loadFinished';
  readonly at: number;
  readonly ticket: LoadTicket;
  readonly plan: Plan | null;
}

export type ModesFinished = {
  readonly type: 'modesFinished';
  readonly ticket: LoadTicket;
  readonly at: number;
  readonly needs: readonly StartMode[] | null;
};

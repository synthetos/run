import type { JobState } from '../types.ts';

/** Each new load has its own source, even after unload resets the numeric job id. */
export interface LoadSource {
  readonly id: number;
  readonly name: string;
  /** FNV-1a of the file text, hex: the page checks it is the file it previewed. */
  readonly hash: string;
  readonly bytes: number;
  /** Each ticket's identity is a fresh generation, private to this session. */
  readonly check?: LoadTicket | undefined;
}

export interface LoadTicket {
  readonly purpose: 'load';
  readonly epoch: number;
  readonly source: JobState['source'];
}

export interface LoadFinished {
  readonly type: 'loadFinished';
  readonly at: number;
  readonly ticket: LoadTicket;
  readonly plan: Pick<JobState, 'lines' | 'secondsFrom' | 'startModes'> & { report: NonNullable<JobState['report']> } | null;
}

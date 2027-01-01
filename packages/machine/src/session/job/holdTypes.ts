import type { FirstTool } from '@synthetos/safety';
import type { Expected } from '../readTypes.ts';
import type { LiftChance } from '../stopLift/types.ts';

/** C42: the bit in the spindle, confirmed for one file, one tool number and one connection. */
export interface ToolInConfirm {
  readonly job: number;
  readonly number: number;
  readonly epoch: number;
}

export interface ToolReport {
  /** The first tool change, when C42 can be asked for it (H74). */
  readonly firstTool?: FirstTool;
}

/** Kept with the tool change the job stopped at, and with the breakpoint where Spindle off was pressed. */
export interface SpindleAhead {
  /** The line with which the file turns the spindle on before its next stop (spindleFollows.ts); absent when none does. */
  readonly spindleAt?: number | undefined;
}

export interface SpindleAtStop extends SpindleAhead {
  /** Spindle off was pressed at this breakpoint, and the file has it on (breakpointSpindle.ts). */
  readonly spindleOff?: BreakpointSpindle;
}

/** What a Resume at a breakpoint starts again. */
export interface BreakpointSpindle {
  readonly spindle: 'cw' | 'ccw';
  /** The file's speed, or null when it is not known. */
  readonly speed: number | null;
  /** The file itself turns it on before its next move, so Run does not. */
  readonly restartsSpindle: boolean;
}

export interface JobHold {
  /** This run's one lift after Stop job (stopLift/chance.ts); absent: this run has none and says nothing about it. */
  readonly lift?: LiftChance | undefined;
  /** When the current pause was asked for (Pause, or a refused line). */
  readonly pauseAt: number | null;
  /** C42, for this run only: the tool number confirmed at Start. Gone after a Pause. */
  readonly toolIn?: number | undefined;
  readonly repeatOn?:{ readonly entry: Expected; readonly epoch: number } | null;
}

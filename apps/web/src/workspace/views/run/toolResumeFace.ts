/**
 * What the Resume button says at a tool change, and what one press on it confirms (SAFETY H74, C35). The session
 * decides again: it starts the spindle only with `spindleRestart`, and refuses without.
 *
 * Pure.
 */
import { c35 } from '@synthetos/safety';
import type { JobSnapshot } from '../../jobUi.ts';
import { num } from '../../spindleReadout.ts';

type ToolChange = NonNullable<JobSnapshot['toolChange']>;
/** The spindle as the file had it at the stop, here or at a breakpoint (breakpointStop.tsx). */
export type SpindleBefore = Pick<ToolChange, 'spindle' | 'speed' | 'restartsSpindle' | 'spindleFollows'>;

export interface ResumeFace {
  readonly label: string;
  /** Run is the one that starts the spindle, and the label said so. */
  readonly spindleRestart: boolean;
  /** Why it is off, or null. */
  readonly off: string | null;
}

/** The speed Run starts the spindle with, or null when Run does not start it. */
function startsAt({ spindle, restartsSpindle, speed }: ToolChange): number | null {
  return spindle === 'off' || restartsSpindle ? null : speed;
}

export function resumeFace(tc: SpindleBefore): ResumeFace {
  if (tc.restartsSpindle) return { label: c35(), spindleRestart: false, off: null };
  // The file can move first and turn it on then: that is after the press too.
  if (tc.spindle === 'off') return { label: tc.spindleFollows === true ? c35() : 'Resume', spindleRestart: false, off: null };
  if (tc.speed === null) return { label: 'Resume', spindleRestart: false, off: 'The spindle was on, but its speed is not known.' };
  return { label: c35(), spindleRestart: true, off: null };
}

/** What Resume does before the job goes on, on the tool's name: only what is true now. */
export function resumeWay(tc: ToolChange): string {
  const speed = startsAt(tc);
  return [
    `Tool change at line ${tc.line}.`,
    ...(tc.moved === true ? ['Resume goes back to where the job stopped, at a safe height.'] : []),
    ...(speed === null ? [] : [`Then Run starts the spindle at ${num(speed)} rpm.`]),
  ].join(' ');
}

/**
 * Spindle off pressed while a job waits at a breakpoint, and the file has the spindle on there (H75): the next Resume
 * starts it again, with the file's own direction and speed. Kept on the stop, so it ends with the stop.
 */
import type { SentLine } from '@synthetos/safety';
import { WORD } from './fileModes.ts';
import { motionLineKind, spindleLine } from './motionLines.ts';
import type { BreakpointSpindle } from './job/holdTypes.ts';
import { fileStartsAt } from './job/spindleFollows.ts';
import type { JobStopPoint, SessionState } from './types.ts';

type Line = Pick<SentLine, 'body' | 'motion'>;
interface Words {
  /** The spindle as the line leaves it. `change`: M6, before which Run turns it off itself. */
  readonly spindle?: 'off' | 'cw' | 'ccw' | 'change';
  readonly speed?: number;
}

const COMMANDS: Readonly<Record<number, Words['spindle']>> = { 2: 'off', 3: 'cw', 4: 'ccw', 5: 'off', 6: 'change', 30: 'off' };

function words({ body }: Line): Words {
  let out: Words = {};
  for (const [, letter, number] of body.toUpperCase().matchAll(WORD)) {
    const spindle = letter === 'M' ? COMMANDS[Number(number)] : undefined;
    if (spindle !== undefined) out = { ...out, spindle };
    if (letter === 'S') out = { ...out, speed: Number(number) };
  }
  return out;
}

/** The spindle as the file has it before `index`, or null when off. The tool changes before it do not count: Run put it back on. */
function commandedBefore(lines: readonly Line[], index: number): Pick<BreakpointSpindle, 'spindle' | 'speed'> | null {
  let spindle: BreakpointSpindle['spindle'] | undefined;
  let speed: number | undefined;
  for (let i = index - 1; i >= 0 && (spindle === undefined || speed === undefined); i--) {
    const at = words(lines[i] as Line);
    speed ??= at.speed;
    if (spindle !== undefined || at.spindle === undefined || at.spindle === 'change') continue;
    if (at.spindle === 'off') return null;
    spindle = at.spindle;
  }
  if (spindle === undefined) return null;
  const known = speed !== undefined && motionLineKind(spindleLine(spindle, speed)) !== undefined;
  return { spindle, speed: known ? (speed as number) : null };
}

/** What the file does with the spindle from `index` on, before its next move; undefined when it moves first. */
function nextCommand(lines: readonly Line[], index: number): Words['spindle'] {
  for (const line of lines.slice(index)) {
    const { spindle } = words(line);
    if (spindle !== undefined) return spindle;
    if (line.motion !== null) return undefined;
  }
  return 'off';
}

/** What a Resume at the breakpoint before `index` has to start, or undefined: the file has the spindle off, or turns it off before it moves. */
export function breakpointSpindle(lines: readonly Line[], index: number): BreakpointSpindle | undefined {
  const on = commandedBefore(lines, index);
  if (on === null) return undefined;
  const next = nextCommand(lines, index);
  if (next === 'off' || next === 'change') return undefined;
  return { ...on, restartsSpindle: next !== undefined };
}

/** The job after a Spindle off: at a breakpoint the stop keeps what Resume has to start, and where the file starts it itself. */
export function spindleTurnedOff(s: SessionState): SessionState['job'] {
  const j = s.job;
  if (j?.phase !== 'breakpoint') return j;
  const stop = j.stop as JobStopPoint;
  const spindleOff = breakpointSpindle(j.lines, stop.index);
  return { ...j, stop: { ...stop, spindleAt: fileStartsAt(j.lines, stop.index), ...(spindleOff === undefined ? {} : { spindleOff }) } };
}

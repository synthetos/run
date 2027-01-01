/** Which waiting lines belong to the press of the motion layer, and whether nothing of it has been written yet. */
import type { Intent } from '@synthetos/safety';
import { ABSOLUTE_MM_LINE, CLEAR_TEMP_OFFSET_LINE, UNITS_LINE } from '../motionLines.ts';
import type { MotionCtx, PendingRead, SessionState, TypedMoveCtx } from '../types.ts';

/** The intents of the lines a motion context owns. An output, a clear or a job's line has its own owner. */
const OWNED: ReadonlySet<Intent | undefined> = new Set<Intent>(['jog', 'goToZero', 'home', 'setWorkZero', 'setMachinePosition', 'tempOffset', 'selectCoordSystem', 'typedMove']);

export function owns(entry: PendingRead): boolean {
  return entry.purpose === 'motion' && OWNED.has(entry.intent);
}

/** The first line of the press is among these waiting or dropped ones, so nothing of it reached the board. */
export function unsent(ctx: MotionCtx, lines: readonly PendingRead[]): boolean {
  if (ctx.op === 'goToZero') return lines.some((q) => q.line === ABSOLUTE_MM_LINE);
  if (ctx.op === 'jog') return lines.some((q) => q.line === UNITS_LINE);
  if (ctx.clearFirst) return lines.some((q) => q.line === CLEAR_TEMP_OFFSET_LINE);
  if (ctx.op !== 'typed') return true; // any other change and a homing are one line
  const typed = ctx.typed as TypedMoveCtx;
  return typed.raise.length > 0 ? !typed.raised && ctx.steps.length === typed.raise.length - 1 : typed.next === 1;
}

/** The press waits for its first line to be written, so it moves nothing yet. For the page's words only. */
export function pressWaits({ motion, queue }: SessionState): boolean {
  const lines = queue.filter(owns);
  return motion !== null && lines.length > 0 && unsent(motion, lines);
}

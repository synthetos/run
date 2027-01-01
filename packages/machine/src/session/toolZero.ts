/**
 * Where Z zero goes at a manual tool change (SAFETY H74): to the coordinate system whose Z zero the file moves by up to
 * the next tool change, which need not be the one active at the stop. When the file uses more than one, one zero cannot
 * be right for all of them: refused at the press, with nothing changed. The same when the file sets Z itself after the
 * change (the tool length, or the saved offset): the zero would hold only up to that line.
 *
 * This is the G-code rule, the same for every board. How a board writes and reports the offset: toolZeroBoard.ts.
 */
import type { Wcs, ZeroSetByFile } from '@synthetos/safety';
import { activeSystem } from './motion/model.ts';
import { offsetsSince, offsetToken, positionIn } from './toolZeroBoard.ts';
import type { ToolZeroView } from './toolZeroTypes.ts';
import type { JobState, SessionState } from './types.ts';

export const systemNumber = (code: Wcs): number => Number(code.slice(1)) - 53;

/** "G54 and G55", "G54, G55 and G56". */
function named(systems: readonly Wcs[]): string {
  return `${systems.slice(0, -1).join(', ')} and ${systems.at(-1) as string}`;
}

/** The system Z zero is written to now; null when it is not known. */
export function zeroSystem(s: SessionState): number | null {
  const [first] = systemsAhead(s);
  return first === undefined ? activeSystem(s) : systemNumber(first);
}

/** Why Z cannot be zeroed at this tool change, or null. */
export function zeroRefusal(s: SessionState): string | null {
  const systems = systemsAhead(s);
  if (systems.length > 1) return `The file uses ${named(systems)} after this tool change, so Z can't be zeroed here.`;
  const setBy = changeAt(s)?.zSetBy;
  return setBy === undefined ? null : setByFile(setBy);
}

export const setByFile = ({ line, code }: ZeroSetByFile): string => `The file sets Z itself after this tool change (${code}, line ${line}), so Z can't be zeroed here.`;

const changeAt = (s: SessionState): JobState['toolChange'] => (s.job?.phase === 'toolChange' ? s.job.toolChange : null);

const systemsAhead = (s: SessionState): readonly Wcs[] => changeAt(s)?.zSystems ?? [];

/** The offsets the page needs to show the position in a system that is not active; read once the card is there. */
export function toolZeroReads(s: SessionState): readonly string[] {
  const active = activeSystem(s);
  const target = zeroSystem(s);
  return active === null || target === null || target === active || zeroRefusal(s) !== null ? [] : [offsetToken(active), offsetToken(target)];
}

/** After a zero was sent and not refused: Resume checks the rest of the job with it, once its read-back came (changeReceipt.ts). */
export function noteZeroed(t: { s: SessionState; set(patch: Partial<SessionState>): void }, system: number): void {
  const { job } = t.s;
  if (job?.phase !== 'toolChange' || job.toolChange === null) return;
  t.set({ job: { ...job, toolChange: { ...job.toolChange, zeroed: system, zeroRead: false } } });
}

export function toolZeroView(s: SessionState): ToolZeroView | null {
  const refusal = zeroRefusal(s);
  if (refusal !== null) return { system: null, work: null, offset: null, refusal };
  const active = activeSystem(s);
  const target = zeroSystem(s);
  if (target === null || target === active) return null;
  // Another system than the active one is only ever named by a tool change the job stands at.
  const stoppedAt = (s.job as JobState).toolChange?.stoppedAt as number;
  const offset = offsetsSince(s, target, stoppedAt);
  const from = active === null ? null : offsetsSince(s, active, stoppedAt);
  return { system: `G${53 + target}` as Wcs, work: offset === null || from === null ? null : positionIn(s.live.pos, from, offset), offset, refusal: null };
}

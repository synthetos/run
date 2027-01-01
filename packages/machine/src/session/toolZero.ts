/**
 * Where Z zero goes at a manual tool change (SAFETY H74): to the coordinate system whose Z zero the file moves by up to
 * the next tool change, which need not be the one active at the stop. The board works out `G10 L20 P<n>` from the
 * machine position, so it is right for a system that is not active. When the file uses more than one, one zero cannot
 * be right for all of them: refused at the press, with nothing changed.
 */
import type { Wcs } from '@synthetos/safety';
import { activeSystem } from './motion/model.ts';
import type { AxisGroup, ToolZeroView } from './toolZeroTypes.ts';
import type { Axis, JobState, SessionState } from './types.ts';

export const systemNumber = (code: Wcs): number => Number(code.slice(1)) - 53;
const tokenOf = (system: number): string => `g${53 + system}`;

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
  return systems.length < 2 ? null : `The file cuts in ${named(systems)} after this tool change, so Z can't be zeroed here.`;
}

function systemsAhead(s: SessionState): readonly Wcs[] {
  return s.job?.phase === 'toolChange' ? s.job.toolChange?.zSystems ?? [] : [];
}

/** The offsets the page needs to show the position in a system that is not active; read once the card is there. */
export function toolZeroReads(s: SessionState): readonly string[] {
  const active = activeSystem(s);
  const target = zeroSystem(s);
  return active === null || target === null || target === active || zeroRefusal(s) !== null ? [] : [tokenOf(active), tokenOf(target)];
}

/** The change set Z zero with `line` (`G10 L20 P<n> ...`): the system it named. */
export function zeroedSystem(line: string): number {
  return Number(/P(\d)/.exec(line)?.[1]);
}

/** After a zero was sent and not refused: Resume checks the rest of the job with it. */
export function noteZeroed(t: { s: SessionState; set(patch: Partial<SessionState>): void }, system: number): void {
  const { job } = t.s;
  if (job?.phase !== 'toolChange' || job.toolChange === null) return;
  t.set({ job: { ...job, toolChange: { ...job.toolChange, zeroed: system } } });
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
  return { system: `G${53 + target}` as Wcs, work: offset === null || from === null ? null : shifted(s.live.pos, from, offset), offset, refusal: null };
}

/** Read since the stop, so in the units the board works in now, as the reported position is. */
function offsetsSince(s: SessionState, system: number, since: number): AxisGroup | null {
  const read = s.values[tokenOf(system)];
  if (read === undefined || read.status !== 0 || read.at <= since) return null;
  return read.value as AxisGroup;
}

/** The active position plus the active offset is the position without either; less the other offset, it is that system's. */
function shifted(pos: AxisGroup, from: AxisGroup, to: AxisGroup): AxisGroup {
  const out: Partial<Record<Axis, number>> = {};
  for (const axis of Object.keys(pos) as Axis[]) {
    const z = Number(pos[axis]) + Number(from[axis]) - Number(to[axis]);
    if (Number.isFinite(z)) out[axis] = Math.round(z * 1e4) / 1e4;
  }
  return out;
}

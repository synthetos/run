/**
 * Where the job stopped at a tool change (SAFETY H74). It is kept from one `mpo` read only, written after rest is
 * confirmed and `M5` and `M9` are answered (job/readStop.ts). A pushed report is no evidence: it can be one report
 * interval old, from while the machine still moved. A read that is refused, incomplete, damaged or lost is no position.
 *
 * Pure functions over the reducer's transition; nothing here touches a port or a clock.
 */
import type { JsonValue } from '@synthetos/protocol';
import type { Axis, JobState, SessionState } from './types.ts';

type Position = Readonly<Partial<Record<Axis, number>>>;

/** The position of the tool change is still to be read; not once Stop job was pressed. */
export function stopUnread(j: JobState): boolean {
  return j.phase === 'outputsOff' && !j.stopping && j.toolChange?.at === null;
}

/** The read was answered. True when the position is known now. */
export function takeStopPosition(t: { s: SessionState; set(patch: Partial<SessionState>): void }, value: JsonValue | undefined): boolean {
  const job = t.s.job;
  const at = positionOf(value);
  if (job === null || !stopUnread(job) || at === null) return false;
  t.set({ job: { ...job, toolChange: { ...(job.toolChange as NonNullable<JobState['toolChange']>), at } } });
  return true;
}

/** Moved from there by a person; null while that cannot be told. */
export function movedFromStop({ job, live, motion }: SessionState): boolean | null {
  const at = job?.toolChange?.at ?? null;
  // After a jog the last report can be from while it still moved: nothing is said until its end is read.
  if (at === null || (motion === null && live.awaitingAxes !== undefined)) return null;
  // An axis with no number is not shown to be there: moved.
  return (['x', 'y', 'z'] as const).some((a) => !(Math.abs(Number(live.mpo[a]) - Number(at[a])) <= 0.01));
}

/** Every axis of the answer, mm; null unless X, Y and Z are all numbers. */
function positionOf(value: JsonValue | undefined): Position | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const at = Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === 'number' && Number.isFinite(v))) as Position;
  return at.x === undefined || at.y === undefined || at.z === undefined ? null : at;
}

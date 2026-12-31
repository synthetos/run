/**
 * The work zeros this connection set and read back, by system (1 = G54 .. 6 = G59) and axis: the board's total
 * offset (`ofs`, mm) as the read-back of that Zero showed it. The page compares it with the offset the board has now
 * (apps/web cutZero.ts), so any other source of an offset ends it there. Here it ends with the machine's frame it was
 * set in: a homing or a set position of its axis, or a position that is not known (UNKNOWN: a reset, a fault).
 * For the words only: nothing the session allows or refuses reads it.
 */
import type { WorkZeros, ZeroAxis } from './liveState.ts';
import type { JogAxis, ReadValue, SessionState } from './types.ts';

interface NoticeTx {
  s: SessionState;
  set(patch: Partial<SessionState>): void;
}

const AXES: readonly ZeroAxis[] = ['x', 'y', 'z'];

function publish(t: NoticeTx, zeros: WorkZeros): void {
  const { workZeros: _old, ...notices } = t.s.notices;
  t.set({ notices: Object.keys(zeros).length === 0 ? notices : { ...notices, workZeros: zeros } });
}

/** A Zero of `axes` in `system` was read back; `ofs` is the total offset in that read-back. */
export function noteWorkZero(t: NoticeTx, zero: { readonly system: number; readonly axes: readonly string[] }, ofs: ReadValue): void {
  const set = AXES.filter((a) => zero.axes.includes(a));
  if (set.length === 0) return;
  const read = ofs.value as Readonly<Record<ZeroAxis, number>>;
  const now: Partial<Record<ZeroAxis, number>> = { ...t.s.notices.workZeros?.[zero.system] };
  for (const a of set) now[a] = read[a];
  publish(t, { ...t.s.notices.workZeros, [zero.system]: now });
}

/** The machine's frame moved on `axes`, or is not known (every axis). */
export function forgetWorkZeros(t: NoticeTx, axes: readonly JogAxis[] = AXES): void {
  if (t.s.notices.workZeros === undefined) return;
  const left: Record<number, Partial<Record<ZeroAxis, number>>> = {};
  for (const [system, zero] of Object.entries(t.s.notices.workZeros)) {
    const kept = Object.entries(zero).filter(([a]) => !axes.includes(a as JogAxis));
    if (kept.length > 0) left[Number(system)] = Object.fromEntries(kept);
  }
  publish(t, left);
}

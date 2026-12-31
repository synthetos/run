/**
 * While Stop job runs its sequence (`!`, `%`, M5, M9), nothing that waits its turn may hold it up (SAFETY §4.4).
 *
 * A waiting line that writes, or that leads to a write, is dropped and its owner told: most of them are not allowed
 * while a job stops, and one left at the head of the queue kept the stop's own reads from ever going out. Written
 * after the stop, it would act on a press from before it. Reads only wait: the stop's own lines go ahead of them.
 */
import type { PendingRead, ReadPurpose } from '../types.ts';
import type { ReducerDeps } from './deps.ts';
import { flagUnsent } from './flagUnsent.ts';
import type { Tx } from './transaction.ts';

function ofStop(q: PendingRead): boolean {
  return q.purpose === 'poll' || (q.purpose === 'modes' && q.modesFor === 'motion') || (q.purpose === 'motion' && q.intent === 'stopJob');
}

const SETTING: ReadonlySet<ReadPurpose> = new Set<ReadPurpose>(['gate', 'setting']);
const BOOT: ReadonlySet<ReadPurpose> = new Set<ReadPurpose>(['bootGate', 'boot']);

/** Each owner takes its own lines out of the queue. */
function dropWrites(t: Tx, deps: ReducerDeps): void {
  const waiting = t.s.queue;
  if (waiting.some((q) => SETTING.has(q.purpose))) deps.finishSettingWrite(t, 'refused', 'Not written: the machine is no longer in a state that allows settings writes.');
  if (waiting.some((q) => BOOT.has(q.purpose))) deps.refuseBoot(t, 'something else is in progress: a move, a job or a settings write');
  const lineMode = waiting.some((q) => q.purpose === 'lineMode' && q.value !== undefined);
  t.set({ queue: t.s.queue.filter((q) => q.purpose !== 'jobRuntime' && !(q.purpose === 'lineMode' && q.value !== undefined)) });
  flagUnsent(t, waiting, deps);
  if (lineMode) deps.features.onLineModeAnswer?.(t, null, t.s.live.lastRxAt as number);
}

/** A read of another owner. Any other line that is left keeps its place: at the head it is refused and dropped (`pump`). */
function waits(q: PendingRead, reportWrite: boolean): boolean {
  return !ofStop(q) && q.purpose !== 'motion' && q.line === undefined && !(q.purpose === 'report' && reportWrite);
}

export function stopFirst(t: Tx, deps: ReducerDeps): void {
  if (t.s.motion?.reason !== 'stopJob' || t.s.queue.every(ofStop)) return;
  dropWrites(t, deps);
  const { queue, reports } = t.s;
  const waiting = queue.filter((q) => waits(q, reports.step?.line !== undefined));
  t.set({ queue: [...queue.filter((q) => !waiting.includes(q)), ...waiting] });
}

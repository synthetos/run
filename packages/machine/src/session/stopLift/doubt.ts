/**
 * What ends an open chance without a press (SAFETY §4.4a Safe Z): this program did not run for a while, a late answer
 * shows that a line of the file may have got past the cleared queue, or a line from the board could not be read.
 */
import type { SessionEvent, SessionState } from '../types.ts';
import type { LiftChance, LiftClosed } from './types.ts';

/** The `motion` timer runs every 100 ms from the press on. */
const GAP_MS = 250;
/** From `%` on. */
const CLEARED: ReadonlySet<string | undefined> = new Set(['flush', 'finish', 'lift']);

type Open = Extract<LiftChance, { state: 'open' }>;
type Inbound = Extract<SessionEvent, { type: 'inbound' }>;

/** True when the timer has been away too long: the press may be older than it seems. */
export function slept(lift: Open, at: number): boolean {
  return at - lift.tick > GAP_MS;
}

/** The chance after an event that was no press. */
export function afterEvent(lift: Open, before: SessionState, event: SessionEvent, s: SessionState): LiftChance {
  const at = 'at' in event ? event.at : undefined;
  if (at !== undefined && slept(lift, at)) return closed('slept');
  if (event.type === 'inbound' && CLEARED.has(before.motion?.phase) && disturbed(event.event, before, s)) return closed('disturbed');
  return event.type === 'timer' && event.id === 'motion' && event.seq === before.timers.motion ? { ...lift, tick: event.at } : lift;
}

const closed = (why: LiftClosed): LiftChance => ({ state: 'closed', why });

/** Only the lines of the file carry a number, and the board says it again in its answer. */
function disturbed(line: Inbound['event'], before: SessionState, s: SessionState): boolean {
  return line.kind === 'Garbled' || (line.kind === 'Response' && 'n' in line.r) || lateAnswer(before, s);
}

/** Without a number: while the queue is being cleared, only an answer takes a line of the file off the list of those still owed. */
function lateAnswer(before: SessionState, s: SessionState): boolean {
  const owed = ({ expected }: SessionState): number => expected.filter((e) => e.purpose === 'job').length;
  return s.motion?.phase === 'flush' && owed(s) < owed(before);
}

/** Which Stop job may be followed by the lift: where it was pressed, how fresh it is, and what the machine did then. */
import type { JobState, SessionIntent, SessionState } from '../types.ts';
import type { LiftChance } from './types.ts';

/** A press in another tab counts like one here for this long. */
const TAB_MS = 1000;
/** A phone's request says nothing about its age, so the machine must be seen moving when it arrives. */
const REPORT_MS = 500;

export type Press = Extract<SessionIntent, { intent: 'stopJob' | 'feedhold' | 'spindleOffNow' }>;
type Armed = Extract<LiftChance, { state: 'armed' }>;

/** A person's stop. The release of a jog button is none. */
export function stopPress(request: SessionIntent): Press | null {
  if (request.intent !== 'stopJob' && request.intent !== 'feedhold' && request.intent !== 'spindleOffNow') return null;
  return 'release' in request ? null : request;
}

/** True when this first stop of the run may be followed by the lift. */
export function mayLift(before: SessionState, lift: Armed, press: Press, at: number): boolean {
  if (press.intent !== 'stopJob' || press.origin === undefined || !canLiftFrom(before)) return false;
  if (press.origin === 'page') return true;
  if (press.origin === 'phone') return seenMoving(before, lift.reportAt, at);
  const age = press.origin.tabAgeMs;
  return age >= 0 && age <= TAB_MS;
}

/** This tab tells its worker directly and sends every tab a message: the copy is no second press, as long as nothing was cleared. */
export function isCopy(before: SessionState, first: string | undefined, press: Press): boolean {
  return press.intent === 'stopJob' && press.press !== undefined && press.press === first && before.motion?.phase === 'hold';
}

/** The file runs, or an ordinary Pause has fully stopped it. Not at a stop point, nor on the way into one. */
function canLiftFrom(s: SessionState): boolean {
  const j = s.job as JobState;
  if (s.motion !== null || j.stopping || (j.stop !== null && j.stop.kind !== 'end')) return false;
  if (j.phase === 'paused') return s.base === 'HELD';
  // The board itself may stand at a stop Run has not shown yet.
  return (j.phase === 'running' || j.phase === 'ending') && s.live.machineClass !== 'programStop' && !s.live.hold;
}

/** `live` holds what the board said last, so a later rest or hold counts too. */
function seenMoving({ job, live }: SessionState, reportAt: number | undefined, at: number): boolean {
  return job?.phase === 'running' && reportAt !== undefined && at - reportAt <= REPORT_MS && live.stat === 5 && (live.vel ?? 0) !== 0;
}

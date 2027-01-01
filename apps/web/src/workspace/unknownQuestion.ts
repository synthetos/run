/**
 * What the position question says and which answers it has (SAFETY §5 W6). In order: a job or search that was cut
 * off, a link this page lost, then a reload. A discarded page keeps the question it had before (§4.6).
 */
import {
  RESET_AND_RECONNECT, w6CutJobBody, w6CutJobBodySpindleOn, w6CutJobQuestion, w6LostBody, w6NotVerified, w6Question,
  w6QuestionBody, w6ReloadBody, w6ReloadLater, w6ReloadQuestion, w6ReloadVerify, w6Verify,
} from '@synthetos/safety';
import { stalledHomeReport } from './interruptedSearch.ts';
import type { LiveView } from './model.ts';
import { displayReadouts } from './spindleReadout.ts';

type Snapshot = NonNullable<LiveView['message']>['snapshot'];

/** The Position card's line (SAFETY §3), also the question's body on a board that was not the one before the reload. */
export const POSITION_NOT_VERIFIED = 'Position not verified.';

export interface PositionQuestion {
  readonly title: string;
  /** Null when the title says it all. */
  readonly body: string | null;
  /** The answer that trusts the position, or null when only Home or Set position can. */
  readonly verify: string | null;
  readonly later: string;
  /** Set position… in the question itself. After a reload it stays in the Position card. */
  readonly setPosition: boolean;
}

/** A search or a job that was cut off did move the machine: only Home or Set position answers that. */
export function cutShort({ live }: Snapshot): boolean {
  return !!live.interruptedHome || !!live.interruptedJob;
}

/** `lostHere` and `notReloaded` are the page's: how the last session ended (model.ts). */
export function positionQuestion(s: Snapshot, { lostHere = false, notReloaded = false }: Pick<LiveView, 'lostHere' | 'notReloaded'>): PositionQuestion {
  const alarm = ['alarm', 'shutdown', 'panic', 'softAlarm'].includes(s.live.machineClass ?? '');
  const body = questionDetail(s, alarm, lostHere);
  const reload = s.notices.previousLiveSession === true && !lostHere && !notReloaded && !cutShort(s) && !s.notices.limitHit;
  const setPosition = !reload && !alarm && !stalledHomeReport(s);
  if (!canTrust(s)) return { title: s.live.interruptedJob ? w6CutJobQuestion() : w6NotVerified(), body, verify: null, later: 'Later', setPosition };
  return reload
    ? { title: w6ReloadQuestion(), body, verify: w6ReloadVerify(), later: w6ReloadLater(), setPosition }
    : { title: w6Question(), body, verify: w6Verify(), later: 'Later', setPosition };
}

/** A board that restarted counts from 0 again: the session takes no answer that trusts it then (positionCount.ts). */
function canTrust(s: Snapshot): boolean {
  return !cutShort(s) && s.positionCount.trusted;
}

function questionDetail(s: Snapshot, alarm: boolean, lostHere: boolean): string | null {
  if (stalledHomeReport(s)) return RESET_AND_RECONNECT;
  // Clear alarm needs a trusted position first, so only a reset is left (also when it is the count that is broken).
  if (alarm && (s.live.interruptedHome || !s.positionCount.trusted)) return [s.notices.limitHit, RESET_AND_RECONNECT].filter(Boolean).join(' ');
  return s.notices.limitHit ?? questionBody(s, lostHere);
}

/** A job that was cut off says more than how the link ended, so it comes first. */
function questionBody(s: Snapshot, lostHere: boolean): string | null {
  if (s.live.interruptedJob) return displayReadouts(s)?.spe === 1 ? w6CutJobBodySpindleOn() : w6CutJobBody();
  if (!s.notices.previousLiveSession) return 'The machine is not homed: home again before relying on positions.';
  if (lostHere) return w6LostBody();
  // The last session was on another machine, so nothing is said about this one having moved.
  if (s.notices.reloadBoard === 'different') return canTrust(s) ? POSITION_NOT_VERIFIED : null;
  // The sentence for this board names Not sure, which is there only beside an answer that trusts the position.
  return s.notices.reloadBoard === 'same' && canTrust(s) ? w6ReloadBody() : w6QuestionBody();
}

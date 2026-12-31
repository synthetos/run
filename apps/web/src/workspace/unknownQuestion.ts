/**
 * What the position question says and which answers it has (SAFETY §5 W6), from the snapshot alone. In order: a job
 * or search that was cut off, a link this page lost, then a reload.
 */
import {
  RESET_AFTER_INTERRUPTED_HOME, w6CutJobBody, w6CutJobBodySpindleOn, w6CutJobQuestion, w6LostBody, w6Question,
  w6QuestionBody, w6ReloadBody, w6ReloadLater, w6ReloadQuestion, w6ReloadVerify, w6Verify,
} from '@synthetos/safety';
import { stalledHomeReport } from './interruptedSearch.ts';
import type { LiveView } from './model.ts';
import { displayReadouts } from './spindleReadout.ts';

type Snapshot = NonNullable<LiveView['message']>['snapshot'];

export interface PositionQuestion {
  readonly title: string;
  readonly body: string;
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

export function positionQuestion(s: Snapshot, lostHere: boolean): PositionQuestion {
  const alarm = ['alarm', 'shutdown', 'panic', 'softAlarm'].includes(s.live.machineClass ?? '');
  const body = questionDetail(s, alarm, lostHere);
  if (s.notices.previousLiveSession && !lostHere && !cutShort(s) && !s.notices.limitHit) {
    return { title: w6ReloadQuestion(), body, verify: w6ReloadVerify(), later: w6ReloadLater(), setPosition: false };
  }
  const title = s.live.interruptedJob ? w6CutJobQuestion() : w6Question();
  return { title, body, verify: cutShort(s) ? null : w6Verify(), later: 'Later', setPosition: !alarm && !stalledHomeReport(s) };
}

function questionDetail(s: Snapshot, alarm: boolean, lostHere: boolean): string {
  if (stalledHomeReport(s)) return RESET_AFTER_INTERRUPTED_HOME;
  if (alarm && s.live.interruptedHome) return [s.notices.limitHit, RESET_AFTER_INTERRUPTED_HOME].filter(Boolean).join(' ');
  return s.notices.limitHit ?? questionBody(s, lostHere);
}

/** A job that was cut off says more than how the link ended, so it comes first. */
function questionBody(s: Snapshot, lostHere: boolean): string {
  if (s.live.interruptedJob) return displayReadouts(s)?.spe === 1 ? w6CutJobBodySpindleOn() : w6CutJobBody();
  if (!s.notices.previousLiveSession) return 'The machine is not homed: home again before relying on positions.';
  if (lostHere) return w6LostBody();
  return s.notices.reloadBoard === 'same' ? w6ReloadBody() : w6QuestionBody();
}

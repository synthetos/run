/**
 * The one line under a Feed or Spindle override row: why the buttons are off, or why the board does less than was
 * asked. One reason at a time. The line itself is always drawn, so a reason that comes or goes moves nothing. Pure.
 */
import type { SnapshotMessage } from '../../machine-worker/rpc.ts';
import { feedDiagnosis, type JobSnapshot } from '../jobUi.ts';
import type { LiveView } from '../model.ts';
import { turningRange } from '../run/boardSpeed.ts';
import { spindleState } from '../spindleReadout.ts';
import { stripStatus } from '../status.ts';
import type { Channel } from './overridePresses.ts';

type Snapshot = SnapshotMessage['snapshot'];
export type Reading = NonNullable<Snapshot['overrides']>['feed'];

/** The board has not said what it holds: nothing to step from. */
export function unread(reading: Reading | undefined): boolean {
  return !reading || reading.requested === null || reading.effective === null || reading.permitted === null;
}

const STARVED = 'Planner starved';
const STARVED_WHY = 'The board ran short of lines to plan: it slows down. The job is still running.';

/** Why the feed is slower than programmed: the firmware's own cause, or the planner short of lines for half a second. */
export function slowFeed(job: Pick<JobSnapshot, 'phase' | 'feedLimit'> | null, starved: boolean): string | null {
  if (job?.phase !== 'running') return null;
  return feedDiagnosis(job.feedLimit) ?? (starved ? STARVED : null);
}

/** The longer explanation of a note, on hover. */
export function noteTitle(note: string | null): string | undefined {
  return note === STARVED ? STARVED_WHY : undefined;
}

export interface NoteFacts {
  /** What slows the feed down (slowFeed); any other reason goes first. */
  readonly slow?: string | null;
  /** The state that turns every button off (blockedWords). */
  readonly blocked: string | null;
  /** The last press on this row was refused. */
  readonly refusal: string | null;
  readonly reading: Reading | undefined;
  /** What holds a capped value (heldWords). */
  readonly held: string;
}

export function overrideNote({ blocked, refusal, reading, held, slow = null }: NoteFacts): string | null {
  if (blocked !== null) return blocked;
  if (refusal !== null) return refusal;
  if (unread(reading)) return 'Waiting for board values';
  if (reading?.permitted === false) return 'locked by the program';
  return reading?.capped === true ? held : slow;
}

/** The strip's own word for a state that needs a person, so buttons that are off have a reason. */
export function blockedWords(view: LiveView, snapshot: Snapshot): string | null {
  if (snapshot.job?.stopping === true) return 'Stopping';
  if (snapshot.overlays.length === 0) return null;
  const { title, tone, pill } = stripStatus(view, null);
  if (pill?.text === 'Check the machine') return pill.text;
  return tone === 'alarm' || tone === 'warn' ? title : null;
}

/** The limit that holds this channel. The spindle's is named only when the reported speed is at that end of its range. */
export function heldWords(channel: Channel, view: LiveView, snapshot: Snapshot): string {
  if (channel === 'feed') return 'Held at an axis speed limit';
  const { live, spin } = spindleState(snapshot);
  // The turning direction's own range: a board can have only one of the two set.
  const range = spin === 0 || spin === null ? null : turningRange(view, spin === 1 ? 'cw' : 'ccw');
  const at = (end: number | undefined) => typeof live?.sps === 'number' && end !== undefined && Math.abs(live.sps - end) < 1;
  if (at(range?.high)) return 'Held at its highest speed';
  return at(range?.low) ? 'Held at its lowest speed' : 'held at a speed limit';
}

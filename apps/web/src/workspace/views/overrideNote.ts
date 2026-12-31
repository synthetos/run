/**
 * The one line under a Feed or Spindle override row: why the buttons are off, or why the board does less than was
 * asked. One reason at a time. The line itself is always drawn, so a reason that comes or goes moves nothing. Pure.
 */
import type { SnapshotMessage } from '../../machine-worker/rpc.ts';
import type { LiveView } from '../model.ts';
import { fileSpeedRanges } from '../run/boardSpeed.ts';
import { spindleState } from '../spindleReadout.ts';
import { stripStatus } from '../status.ts';
import type { Channel } from './overridePresses.ts';

type Snapshot = SnapshotMessage['snapshot'];
export type Reading = NonNullable<Snapshot['overrides']>['feed'];

/** The board has not said what it holds: nothing to step from. */
export function unread(reading: Reading | undefined): boolean {
  return !reading || reading.requested === null || reading.effective === null || reading.permitted === null;
}

export interface NoteFacts {
  /** The state that turns every button off (blockedWords). */
  readonly blocked: string | null;
  /** The last press on this row was refused. */
  readonly refusal: string | null;
  readonly reading: Reading | undefined;
  /** What holds a capped value (heldWords). */
  readonly held: string;
}

export function overrideNote({ blocked, refusal, reading, held }: NoteFacts): string | null {
  if (blocked !== null) return blocked;
  if (refusal !== null) return refusal;
  if (unread(reading)) return 'Waiting for board values';
  if (reading?.permitted === false) return 'locked by the program';
  return reading?.capped === true ? held : null;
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
  const ranges = fileSpeedRanges(view);
  const range = spin === 1 ? ranges?.cw : spin === -1 ? ranges?.ccw : undefined;
  const at = (end: number | undefined) => typeof live?.sps === 'number' && end !== undefined && Math.abs(live.sps - end) < 1;
  if (at(range?.high)) return 'Held at its highest speed';
  return at(range?.low) ? 'Held at its lowest speed' : 'held at a speed limit';
}

import { reportedRapid } from '../rapidReport.ts';
import type { SnapshotMessage } from '../../machine-worker/rpc.ts';

type Snapshot = SnapshotMessage['snapshot'];
type JobSnapshot = NonNullable<Snapshot['job']>;

export interface JobProgress {
  readonly stopped: boolean;
  readonly pct: number | null;
  readonly line: string | null;
}

/** After an early end, neither later status reports nor queued answers locate the stop. */
export function jobLocation(job: JobSnapshot) {
  const stopped = job.phase === 'stopped' || job.phase === 'failed';
  const refused = job.phase === 'failed' && job.sent === 0 && job.acked === 0 && job.stoppedAt === null;
  return { stopped, refused, at: stopped ? job.stoppedAt : job.executing };
}

export function jobProgress(job: JobSnapshot): JobProgress {
  const { stopped, at, refused } = jobLocation(job);
  if (refused) return { stopped, pct: null, line: null };
  if (stopped && at === null) return { stopped, pct: null, line: 'No line reported' };
  if (job.phase === 'done') return { stopped, pct: 100, line: at === null ? null : `file line ${at.line}` };
  const done = at?.n;
  const pct = done === undefined ? null : job.total === 0 ? 0 : Math.min(100, Math.round((done / job.total) * 100));
  if (job.phase === 'toolChange' && job.toolChange) return { stopped, pct, line: `Tool change at line ${job.toolChange.line}` };
  const starting = job.acked === 0 && ['checking', 'preparing', 'running'].includes(job.phase);
  const line = at === null ? (starting ? 'Starting' : 'Waiting for the board’s report') : `${stopped ? 'Stopped at ' : ''}file line ${at.line}`;
  return { stopped, pct, line };
}

export function showHoldHelp(job: JobSnapshot, s: Snapshot | null): boolean {
  return (job.phase === 'paused' || (job.phase === 'running' && (s?.live.hold ?? 0) !== 0)) && s?.classification?.dialectId === 'tinyg-en' && (s.identity?.fb ?? 0) >= 450.04;
}

/** Only the actual speed is known: a rapid has no programmed feed, and at the start the board has not reported one yet. */
function actualOnly(s: Snapshot | null): boolean {
  return !s?.overlays.includes('LOST') && (reportedRapid(s) || typeof s?.live.feed !== 'number');
}

export function feedLabel(s: Snapshot | null): string {
  return actualOnly(s) ? 'Feed, actual' : 'Feed, actual / programmed';
}

export function feedText(s: Snapshot | null, units: string): string {
  if (s?.overlays.includes('LOST')) return `unknown / unknown ${units}`;
  if (actualOnly(s)) return typeof s?.live.vel === 'number' ? Math.round(s.live.vel) + ' ' + units : 'unknown';
  const feed = s?.live.feed;
  const vel = s?.live.vel;
  return `${typeof vel === 'number' ? Math.round(vel) : 'unknown'} / ${typeof feed === 'number' ? Math.round(feed) : 'unknown'} ${units}`;
}

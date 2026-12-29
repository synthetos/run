import type { JobSnapshot, JobUi } from '../jobUi.ts';

export interface JobProgress {
  readonly stopped: boolean;
  readonly pct: number | null;
  readonly line: string;
}

/** After an early end, neither later status reports nor queued answers locate the stop. */
export function jobLocation(job: JobSnapshot) {
  const stopped = job.phase === 'stopped' || job.phase === 'failed';
  return { stopped, at: stopped ? job.stoppedAt : job.executing };
}

export function jobProgress(job: JobSnapshot): JobProgress {
  const { stopped, at } = jobLocation(job);
  if (stopped && at === null) return { stopped, pct: null, line: 'No line reported' };
  const done = at === null ? job.acked : at.n;
  const pct = job.total === 0 ? 0 : Math.min(100, Math.round((done / job.total) * 100));
  const line = at === null ? (job.acked === 0 ? 'Starting' : 'Waiting for the board’s report') : `${stopped ? 'stopped at ' : ''}file line ${at.line}`;
  return { stopped, pct, line };
}

export function showHoldHelp(job: JobSnapshot, s: JobUi['snapshot']): boolean {
  return (job.phase === 'paused' || (job.phase === 'running' && (s?.live.hold ?? 0) !== 0)) && s?.classification?.dialectId === 'tinyg-en' && (s.identity?.fb ?? 0) >= 450.04;
}

export function feedText(s: JobUi['snapshot'], units: string): string {
  const feed = s?.live.feed;
  const vel = s?.live.vel;
  return `${typeof vel === 'number' ? Math.round(vel) : 'unknown'} / ${typeof feed === 'number' ? Math.round(feed) : 'unknown'} ${units}`;
}

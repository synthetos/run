import type { JobSnapshot, JobUi } from '../jobUi.ts';

export interface JobProgress {
  readonly stopped: boolean;
  readonly pct: number;
  readonly line: string;
}

export function jobProgress(job: JobSnapshot): JobProgress {
  // A job that ended early holds where it ended: the board's later reports never move the card (S7).
  const stopped = (job.phase === 'stopped' || job.phase === 'failed') && job.stoppedAt !== null ? job.stoppedAt : null;
  const at = stopped ?? job.executing;
  const done = at === null ? job.acked : at.n;
  const pct = job.total === 0 ? 0 : Math.min(100, Math.round((done / job.total) * 100));
  const line = stopped !== null ? `stopped at file line ${stopped.line}` : at === null ? (job.acked === 0 ? 'Starting' : 'Waiting for the board’s report') : `file line ${at.line}`;
  return { stopped: stopped !== null, pct, line };
}

export function showHoldHelp(job: JobSnapshot, s: JobUi['snapshot']): boolean {
  return (job.phase === 'paused' || (job.phase === 'running' && (s?.live.hold ?? 0) !== 0)) && s?.classification?.dialectId === 'tinyg-en' && (s.identity?.fb ?? 0) >= 450.04;
}

export function feedText(s: JobUi['snapshot'], units: string): string {
  const feed = s?.live.feed;
  const vel = s?.live.vel;
  return `${typeof vel === 'number' ? Math.round(vel) : 'unknown'} / ${typeof feed === 'number' ? Math.round(feed) : 'unknown'} ${units}`;
}

import type { LiveView } from './model.ts';

type Snapshot = NonNullable<LiveView['message']>['snapshot'];

// EN may stay in cycle after reporting a failed search. This only selects
// recovery guidance. Zero velocity is never proof of rest or permission to move.
export function strandedSearch(s: Snapshot): boolean {
  return s.live.searchStill?.confirmed === true && stalledHomeReport(s);
}

export function stalledHomeReport(s: Snapshot): boolean {
  return s.base === 'CONNECTED_UNKNOWN' && s.live.interruptedHome !== undefined &&
    s.live.stat === 5 && s.live.hold === 0 && s.live.vel === 0 && s.notices.change?.kind === 'failed';
}

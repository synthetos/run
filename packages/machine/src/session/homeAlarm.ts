import type { SessionState } from './types.ts';

/** The matrix only knows the overlay. The actual exception needs this
 * connection's interrupted search and its still-clearable alarm. */
export function canClearHomeAlarm(s: SessionState, phase: 'clearable' | 'clearing'): boolean {
  const { live, job } = s;
  return s.base === 'ALARM' && s.overlays.length === 1 && s.overlays[0] === 'UNKNOWN'
    && live.homeAlarm === phase && !!live.interruptedHome?.length
    && (live.machineClass === 'alarm' || live.machineClass === 'softAlarm')
    && !s.motion && (!job || (['ready', 'blocked', 'done', 'failed', 'stopped'].includes(job.phase) && !job.stopping && job.faultStopAt === null));
}

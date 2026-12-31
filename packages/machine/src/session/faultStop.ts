import type { FaultCause, PendingRead, SessionState } from './types.ts';

/**
 * The faults after which Run starts no full stop for a job by itself, and with ORPHANED_MOTION a pressed Stop job sends
 * only `!`: a stop that already failed, a board that reset (it may be in its bootloader), a write that failed, and an
 * `er` report, whose alarm has already flushed and turned the outputs off. Under a FAULT alone a pressed Stop job is the
 * full stop for every cause, except in ALARM (motion/stops.ts, SAFETY §4.4).
 */
const NO_FULL_STOP: ReadonlySet<FaultCause> = new Set(['stopNotConfirmed', 'bannerAfterReady', 'writeFailed', 'exceptionReport']);

/** After this fault Run may end the job with the full stop (`!`, `%`, M5, M9) by itself. */
export function fullStopAfter(cause: FaultCause): boolean {
  return !NO_FULL_STOP.has(cause);
}

function offOfStop(q: PendingRead | null): boolean {
  return q?.intent === 'stopJob' && (q.line === 'M5' || q.line === 'M9');
}

/**
 * This fault ends a full stop of ours before its `M5` and `M9` were both answered: the spindle or coolant may still be
 * on, and nothing more of that stop says so. An `er` report comes with an alarm, which turned them off.
 */
export function stopLeftOpen(s: SessionState, cause: FaultCause): boolean {
  if (s.motion?.reason !== 'stopJob' || cause === 'exceptionReport') return false;
  return s.motion.phase !== 'finish' || [s.writing, ...s.queue, ...s.expected].some(offOfStop);
}

/** `fullStopAfter` for moves this session did not send. A changed footer may mean another board state than the one classified. */
export function orphanStopAfter(cause: FaultCause | undefined): boolean {
  return cause !== undefined && cause !== 'footerRevisionChanged' && fullStopAfter(cause);
}

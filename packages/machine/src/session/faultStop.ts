import type { FaultCause } from './types.ts';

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

/** The same for moves this session did not send. A changed footer may mean another board state than the one classified. */
export function orphanStopAfter(cause: FaultCause | undefined): boolean {
  return cause !== undefined && cause !== 'footerRevisionChanged' && fullStopAfter(cause);
}

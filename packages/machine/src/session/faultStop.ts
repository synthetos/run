import type { FaultCause } from './types.ts';

/**
 * The faults after which no flush sequence is sent: a stop that already failed, a board that reset (it may be in its
 * bootloader), a write that failed, and an `er` report, whose alarm has already flushed and turned the outputs off.
 */
const NO_FULL_STOP: ReadonlySet<FaultCause> = new Set(['stopNotConfirmed', 'bannerAfterReady', 'writeFailed', 'exceptionReport']);

/** After this fault the full stop (`!`, `%`, M5, M9) may be sent. */
export function fullStopAfter(cause: FaultCause): boolean {
  return !NO_FULL_STOP.has(cause);
}

/** The same for moves this session did not send. A changed footer may mean another board state than the one classified. */
export function orphanStopAfter(cause: FaultCause | undefined): boolean {
  return cause !== undefined && cause !== 'footerRevisionChanged' && fullStopAfter(cause);
}

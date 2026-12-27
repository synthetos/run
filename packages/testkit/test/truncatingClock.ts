import { VirtualClock } from '../src/clock.ts';

/**
 * A clock whose timers fire by whole milliseconds, as Node and Chromium do with a fractional `setTimeout` delay
 * (the fake-serial build runs the endpoint on the host's real timers): the delay is truncated, the order of two
 * timers whose due times are under a millisecond apart is then the order of their truncated due times.
 */
export class TruncatingClock extends VirtualClock {
  override setTimeout(callback: () => void, delayMs: number): number {
    return super.setTimeout(callback, Math.trunc(delayMs));
  }
}

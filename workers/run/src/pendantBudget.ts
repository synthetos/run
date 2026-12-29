/**
 * The per-socket frame allowance of a pendant room (pendantLimits.ts): a token bucket of FRAME_BURST frames refilled
 * at FRAMES_PER_SECOND. Kept in memory only: losing it on eviction just restarts a socket with a full burst.
 */
import { FRAME_BURST, FRAMES_PER_SECOND } from './pendantLimits.ts';

interface Allowance {
  tokens: number;
  at: number;
}

export class FrameBudget {
  readonly #sockets = new WeakMap<object, Allowance>();

  /** Spends one frame for `socket` at `now` (ms); false when the socket has none left. */
  take(socket: object, now: number): boolean {
    const last = this.#sockets.get(socket) ?? { tokens: FRAME_BURST, at: now };
    const refilled = Math.min(FRAME_BURST, last.tokens + (Math.max(0, now - last.at) * FRAMES_PER_SECOND) / 1000);
    if (refilled < 1) {
      this.#sockets.set(socket, { tokens: refilled, at: now });
      return false;
    }
    this.#sockets.set(socket, { tokens: refilled - 1, at: now });
    return true;
  }
}

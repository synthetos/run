/** One per pairing in the pendant worker. Pairing sockets use separate limits. */
export class RoomOpenings {
  readonly #times: number[] = [];

  /** Reserve immediately before opening. Zero admits, otherwise retry after this many ms.
   * Keep the reservation on HTTP refusal. Use one monotonic clock for the pairing.
   */
  reserve(_room: 'standing' | 'session', now: number): number {
    while (this.#times.length && now - this.#times[0]! >= 600_000) this.#times.shift();
    if (this.#times.length >= 30) return this.#times[0]! + 600_000 - now;
    this.#times.push(now);
    return 0;
  }
}

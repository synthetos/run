/** One per pairing in the pendant worker. Pairing sockets use separate limits. */
export class RoomOpenings {
  readonly #times: number[] = [];

  wait(now: number): number {
    while (this.#times.length && now - this.#times[0]! >= 600_000) this.#times.shift();
    return this.#times.length >= 30 ? this.#times[0]! + 600_000 - now : 0;
  }

  /** Single outstanding dial. Count the opening or HTTP refusal on response. */
  reserve(_room: 'standing' | 'session', now: number): number {
    const wait = this.wait(now);
    if (wait) return wait;
    this.#times.push(now);
    return 0;
  }
}

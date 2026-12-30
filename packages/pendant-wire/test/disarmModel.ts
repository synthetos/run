// Test-only reference for a single session, one path and one outstanding Stop.
// Each slot is a fake-clock 100 ms send opportunity. No sender or gate is wired.
export class DisarmModel {
  lastSeq = 0;
  #start: { ms: number; seq: number } | undefined;
  #stopUntil = 0;
  #stopNext = false;
  #ended = false;

  get disarming() { return this.#start !== undefined; }

  begin(ms: number) {
    this.#start ??= { ms, seq: this.lastSeq };
  }

  status(seq: number, gate: number) {
    this.lastSeq = seq;
    if (this.#start && seq > this.#start.seq && (gate === 0 || gate === 1)) {
      this.#start = undefined;
    }
  }

  allowed(id: number) {
    return !this.#ended && (!this.disarming || [4,17,36].includes(id));
  }

  stop(ms: number) {
    this.#stopUntil = ms + 5000;
    this.#stopNext = true;
  }

  slot(ms: number) {
    if (!this.#start) return undefined;
    if (ms < this.#stopUntil) {
      const next = this.#stopNext ? 4 : 17;
      this.#stopNext = !this.#stopNext;
      return next;
    }
    return ms <= this.#start.ms + 1000 ? 17 : undefined;
  }

  end() {
    this.#start = undefined;
    this.#ended = true;
  }
}

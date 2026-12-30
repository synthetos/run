// Monotonic milliseconds. Count only authenticated, non-replayed frames.
// One token is 1000 units, so integer millisecond clocks keep partial refills.
export class Inbound {
  readonly #levels = new Map<string, { at: number; left: number }>();

  admit(channel: string, id: number, now: number) {
    const stop = id === 4 || id === 17;
    if (!stop && ![1,2,3,5].includes(id)) return true;
    const key = (channel === 'relay' ? 'relay' : 'direct') + (stop ? '/stop' : '/rt');
    const limit = stop ? 30000 : 25000;
    const level = this.#levels.get(key) ?? { at: now, left: limit };
    const elapsed = Math.max(0, now - level.at);
    level.left = Math.min(limit, level.left + elapsed * (stop ? 15 : 25));
    level.at += elapsed;
    this.#levels.set(key, level);
    if (level.left < 1000) return false;
    level.left -= 1000;
    return true;
  }
}

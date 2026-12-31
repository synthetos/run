import type { Item } from './rotation.ts';

// Monotonic milliseconds. Count only authenticated, non-replayed frames.
// One token is 1000 units, so integer millisecond clocks keep partial refills.
export class Inbound {
  readonly #levels = new Map<string, { at: number; left: number }>();

  readonly #seen = new Map<number, Item>();
  #highest = 0;
  #disarmedThrough = 0;

  #classify(record: Item) {
    if (record.id === 17) {
      const arm = Number(record.armId);
      if (arm <= this.#disarmedThrough) return 'copy';
      this.#disarmedThrough = arm;
      return 'new';
    }
    const id = Number(record.opId);
    if (id > this.#highest + 1024) return 'pauseAndClose';
    if (id <= this.#highest - 1024) return record.action === 1 ? 'new' : 'expired';
    const old = this.#seen.get(id);
    if (old) {
      return old.machine === record.machine && old.action === record.action && old.target === record.target
        ? 'copy' : 'pauseAndClose';
    }
    while (this.#highest < id) this.#seen.delete(++this.#highest - 1024);
    this.#seen.set(id, {...record});
    return 'new';
  }

  realtime(channel: string, id: number, now: number) {
    if (![1,2,3,5].includes(id)) return 'pass';
    const path = channel === 'relay' ? 'relay' : 'direct';
    if (this.#spend(path + '/rt', now, 25, 25)) return 'pass';
    return this.#spend(path + '/drops', now, 1, 250) ? 'drop' : 'close';
  }

  admit(channel: string, record: Item, now: number) {
    const path = channel === 'relay' ? 'relay' : 'direct';
    if (record.id !== 4 && record.id !== 17) return 'pass';
    const kind = this.#classify(record);
    if (kind === 'pauseAndClose') return kind;
    if (kind === 'copy') return this.#spend(path + '/copy', now, 15, 30) ? kind : 'drop';
    if (this.#spend('new', now, 15, 30)) return kind;
    return kind === 'expired' ? 'expiredAndClose' : 'applyAndClose';
  }

  #spend(key: string, now: number, rate: number, capacity: number) {
    const limit = capacity * 1000;
    const level = this.#levels.get(key) ?? { at: now, left: limit };
    const elapsed = Math.max(0, now - level.at);
    level.left = Math.min(limit, level.left + elapsed * rate);
    level.at += elapsed;
    this.#levels.set(key, level);
    if (level.left < 1000) return false;
    level.left -= 1000;
    return true;
  }
}

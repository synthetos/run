import { Clocks, SCALE, time, type Clock } from './clocks.ts';

/** Virtual milliseconds. New clocks read wall time plus a seeded per-name offset.
 * Use separate names for authority, UI, controller, pendant(s), relay and each path.
 * Nothing runs until step/advance. Callbacks are synchronous, including completion
 * events explicitly scheduled by a fake asynchronous service. */
type Task = { clock: Clock; due: number; rank: number; run: () => void; timer: boolean };
type Order = 'first' | 'last' | 'seeded';

export class Timeline extends Clocks {
  readonly #tasks = new Set<Task>();
  readonly #dead = new Set<Clock>();
  readonly #order: Order;
  #seed: number;
  #serial = 0;

  constructor(seed: number, order: Order = 'seeded') {
    super(seed);
    this.#seed = seed >>> 0;
    this.#order = order;
  }

  // Mulberry32. Deliberately non-security-sensitive, reproducible even for seed zero.
  random(): number {
    this.#seed = (this.#seed + 0x6d2b79f5) >>> 0;
    let x = Math.imul(this.#seed ^ (this.#seed >>> 15), this.#seed | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }

  // A restarted worker gets a fresh clock name. Outstanding service work can
  // still finish, but can never be delivered to that new incarnation.
  kill(name: string): void {
    const clock = this.clock(name);
    this.#dead.add(clock);
    for (const task of this.#tasks) if (task.clock === clock) this.#tasks.delete(task);
  }

  complete(service: string, worker: string, ms: number, callback: () => void): void {
    this.after(service, ms, () => this.deliver(worker, callback), 'event');
  }

  // Already issued service work may outlive its caller.
  deliver(worker: string, callback: () => void): void {
    if (!this.#dead.has(this.clock(worker))) this.after(worker, 0, callback, 'event');
  }
  after(name: string, delay: number, run: () => void, kind: 'timer' | 'event' = 'timer'): () => void {
    const clock = this.clock(name);
    const due = time(clock.elapsed + time(delay));
    const order = ++this.#serial;
    const rank = this.#order === 'seeded' ? this.random() : this.#order === 'first' ? order : -order;
    const task = { clock, due, rank, run, timer: kind === 'timer' };
    if (this.#dead.has(clock)) throw new Error('dead clock: ' + name);
    this.#tasks.add(task);
    return () => { this.#tasks.delete(task); };
  }

  // Only the head of each clock's timer queue competes with other sources.
  // Set iteration follows registration order, including equal deadlines.
  *#candidates(): Iterable<Task> {
    const heads = new Map<Clock, Task>();
    for (const task of this.#tasks) {
      if (task.clock.frozen || task.clock.stalled) continue;
      if (!task.timer) {
        yield task;
        continue;
      }
      const head = heads.get(task.clock);
      if (!head || task.due < head.due) heads.set(task.clock, task);
    }
    yield* heads.values();
  }

  #next() {
    let best: Task | undefined;
    let wait = Infinity;
    for (const task of this.#candidates()) {
      const quantum = task.timer ? task.clock.align : 1;
      const due = Math.ceil(task.due / quantum) * quantum;
      // Overdue sources compete at this instant.
      const ticks = (due - task.clock.elapsed) * SCALE - task.clock.fraction;
      const delay = Math.max(0, Math.ceil(ticks / task.clock.rate));
      if (delay < wait || (delay === wait && best && task.rank < best.rank)) {
        best = task;
        wait = delay;
      }
    }
    return { best, wait: Math.max(0, wait) };
  }

  step(): boolean {
    const { best, wait } = this.#next();
    if (!best) return false;
    this.elapse(wait);
    this.#tasks.delete(best);
    best.run();
    return true;
  }

  advance(ms: number, limit = 100000): void {
    const end = time(this.wallMs + time(ms));
    let remaining = time(limit);
    while (this.#next().wait <= end - this.wallMs) {
      if (remaining-- === 0) throw new Error('simulation event limit');
      this.step();
    }
    this.elapse(end - this.wallMs);
  }
}

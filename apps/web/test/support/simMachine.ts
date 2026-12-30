import type { Timeline } from './timeline.ts';

type Piece = { um: number; ms: number };
type Write = { worker: string; piece: Piece; done: (accepted: boolean) => void };

/** Test-only single-axis FIFO. At halt delivery, charge the supplied braking
 * distance immediately against the remaining planner, in travel order.
 * Buffered lines outside the planner and unsent writes can still run after halt.
 * This models a distance budget, without claiming a braking time profile. */
export class SimMachine {
  readonly #sim: Timeline;
  readonly #name: string;
  readonly #latency: number;
  readonly #capacity: number;
  readonly #owner?: () => string | undefined;
  readonly #pending: Write[] = [];
  readonly #halts: number[] = [];
  #busy = false;
  readonly #buffer: Write[] = [];
  readonly #planner: Piece[] = [];
  readonly #results: (() => void)[] = [];
  readonly #inbox = new Map<string, (() => void)[]>();
  #started = 0;
  #position = 0;
  #travel = 0;
  #cancel?: () => void;

  constructor(sim: Timeline, name: string, latency: number, planner: number | { capacity: number; owner: () => string | undefined }) {
    this.#sim = sim;
    this.#name = name;
    this.#latency = latency;
    this.#capacity = typeof planner === 'number' ? planner : planner.capacity;
    if (typeof planner !== 'number') this.#owner = planner.owner;
  }

  get depth(): number { return this.#planner.length; }
  get position(): number { return this.#position + this.#partial(); }
  get travel(): number { return this.#travel + Math.abs(this.#partial()); }

  freezeWrites(active: boolean): void {
    const wire = this.#name + ':wire';
    if (active) this.#sim.pause(wire);
    else this.#sim.resume(wire);
  }
  freezeCompletions(active: boolean): void { this.#sim.stall(this.#name + ':acks', active); }

  write(worker: string, piece: Piece, done: Write['done']): void {
    if (this.#owner && this.#owner() !== worker) {
      throw Object.assign(new Error('write without ownership'), { code: 'not-owner' });
    }
    if (!Number.isSafeInteger(piece.um) || !Number.isSafeInteger(piece.ms) || piece.ms <= 0) {
      throw new RangeError('invalid segment');
    }
    this.#pending.push({ worker, piece: { ...piece }, done });
    this.#transmit();
  }

  halt(brakeUm: number): void {
    if (!Number.isFinite(brakeUm) || brakeUm < 0) throw new RangeError('invalid brake distance');
    this.#halts.push(brakeUm);
    this.#transmit();
  }

  #transmit(): void {
    if (this.#busy) return;
    const halt = this.#halts.shift();
    const request = halt === undefined ? this.#pending.shift() : undefined;
    if (halt === undefined && !request) return;
    this.#busy = true;
    this.#sim.after(this.#name + ':wire', this.#latency, () => {
      this.#busy = false;
      if (halt !== undefined) this.#brake(halt);
      if (request) this.#buffer.push(request);
      this.#admit();
      this.#transmit();
    }, 'event');
  }

  // Buffer wire arrivals until a planner slot is free. Acknowledging a
  // segment means admission, not execution. Backlog survives host death.
  #admit(): void {
    if (this.depth >= this.#capacity) return;
    const request = this.#buffer.shift();
    if (!request) return;
    this.#planner.push(request.piece);
    if (this.depth === 1) this.#start();
    this.#results.push(() => this.#post(request, true));
    this.#sim.after(this.#name + ':acks', 0, () => this.#results.shift()?.(), 'event');
  }

  #post({ worker, done }: Write, accepted: boolean): void {
    const queue = this.#inbox.get(worker) ?? [];
    this.#inbox.set(worker, queue);
    queue.push(() => done(accepted));
    this.#sim.deliver(worker, () => queue.shift()?.());
  }

  #start(): void {
    const piece = this.#planner[0];
    if (!piece) return;
    this.#started = this.#sim.now(this.#name);
    this.#cancel = this.#sim.after(this.#name, piece.ms, () => {
      this.#position += piece.um;
      this.#travel += Math.abs(piece.um);
      this.#planner.shift();
      this.#start();
      this.#admit();
    }, 'event');
  }

  #partial(): number {
    const current = this.#planner[0];
    if (!current) return 0;
    return current.um * Math.min(1, (this.#sim.now(this.#name) - this.#started) / current.ms);
  }

  #brake(remaining: number): void {
    const delta = this.#partial();
    this.#position += delta;
    this.#travel += Math.abs(delta);
    this.#cancel?.();
    for (const [i, piece] of this.#planner.entries()) {
      const distance = piece.um - (i === 0 ? delta : 0);
      const used = Math.min(remaining, Math.abs(distance));
      this.#position += Math.sign(distance) * used;
      this.#travel += used;
      remaining -= used;
    }
    this.#planner.length = 0;
  }
}

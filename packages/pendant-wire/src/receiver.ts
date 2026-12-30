import { Inbound } from './budgets.ts';
import { counterOf, nonce, type Bytes, type Transform } from './frames.ts';
import { checkState } from './index.ts';
import { unpack, type Context } from './packing.ts';

type Sink = {
  // A Waiting transition can leave an empty batch. Read receiver.waiting
  // before exposing position, age or controls. No failed Status escapes.
  deliver(records: NonNullable<ReturnType<typeof unpack>>, channel: Context['channel'], pathGen: number): void;
  end(): void;
};

// One receive direction, one window. Only decrypt work on the same channel is serialized.
export class Receiver {
  readonly #open: Transform;
  readonly #sink: Sink;
  readonly #tails = new Map<Context['channel'], Promise<void>>();
  readonly #slots = new Float64Array(1024).fill(-1);
  #max = -1;
  #closed = false;
  #info: { seq: number; machine: number; axes: number } | null = null;
  #waiting = true;
  #statusSeq = 0;

  get waiting() { return this.#closed || this.#waiting; }

  // Executed only after the entire batch passes structural validation.
  // The PC checks Stop targets separately at dispatch against the live job.
  #accept(record: NonNullable<ReturnType<typeof unpack>>[number]) {
    const seq = Number(record.seq);
    if (record.id === 71) {
      if (this.#info && seq <= this.#info.seq) return false;
      const machine = Number(record.machine);
      const axes = Number(record.axes);
      if (machine !== this.#info?.machine || axes !== this.#info.axes) this.#waiting = true;
      this.#info = { seq, machine, axes };
    }
    if (record.id !== 65) return true;
    if (seq <= this.#statusSeq) return false;
    this.#waiting = checkState(record, this.#info, 0) === 'waiting';
    if (this.#waiting) return false;
    this.#statusSeq = seq;
    return true;
  }

  readonly #budget = new Inbound();
  readonly #now: () => number;

  constructor(open: Transform, sink: Sink, now = () => performance.now()) {
    this.#now = now;
    this.#open = open;
    this.#sink = sink;
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    try {
      this.#sink.end();
    } catch {
      // Already closed. A failed notification must not poison the channel queue.
    }
  }

  receive(context: Context, pathGen: number, input: Bytes) {
    const c = { ...context };
    const bytes = Uint8Array.from(input);
    const prior = this.#tails.get(c.channel) ?? Promise.resolve();
    const next = prior.then(() => this.#process(c, pathGen, bytes));
    this.#tails.set(c.channel, next);
    return next;
  }

  #drop(n: number) {
    return this.#closed || n <= this.#max - 1024 || this.#slots[n % 1024] === n;
  }

  async #process(c: Context, pathGen: number, frame: Bytes) {
    const n = counterOf(frame);
    if (n === null || n > this.#max + 65536) return this.close();
    if (this.#drop(n)) return;
    try {
      const bytes = await this.#open(nonce(n), frame.subarray(0, 10), frame.subarray(10));
      if (this.#drop(n)) return;
      this.#slots[n % 1024] = n;
      this.#max = Math.max(n, this.#max);
      const allowed = this.#budget.admit(c.channel, Number(bytes[1]), this.#now());
      const records = unpack(c, bytes);
      if (!records) return this.close();
      if (!allowed) {
        if (records[0]?.id === 4 && records[0].action === 1) this.#sink.deliver(records, c.channel, pathGen);
        return this.close();
      }
      this.#sink.deliver(records.filter(r => this.#accept(r)), c.channel, pathGen);
    } catch {
      // Close in this continuation before other channels resume.
      this.close();
    }
  }
}

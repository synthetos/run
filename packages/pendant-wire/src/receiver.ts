import { Inbound } from './budgets.ts';
import { counterOf, nonce, type Bytes, type Transform } from './frames.ts';
import { checkState } from './index.ts';
import { unpack, type Context } from './packing.ts';

type Batch = NonNullable<ReturnType<typeof unpack>>;
export type EndReason = 'LocalClose' | 'ProtocolError' | 'ApplicationError' | 'RekeyRequired';
type Sink = {
  // A Waiting transition can leave an empty batch. Read receiver.waiting
  // before exposing position, age or controls. No failed Status escapes.
  deliver(records: NonNullable<ReturnType<typeof unpack>>, channel: Context['channel'], pathGen: number): void;
  // Replies never enter the action path. Even a dropped copy proves liveness.
  reply?(record: Batch[number], kind: 'copy' | 'expired', channel: Context['channel'], pathGen: number): void;
  received?(): void;
  end(reason: EndReason): void;
};

// One receive direction, one window. Only decrypt work on the same channel is serialized.
export class Receiver {
  readonly #open: Transform;
  readonly #sink: Sink;
  readonly #tails = new Map<Context['channel'], Promise<void>>();
  readonly #pending = new Map<Context['channel'], number>();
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

  close(reason: EndReason = 'LocalClose') {
    if (this.#closed) return;
    this.#closed = true;
    try {
      this.#sink.end(reason);
    } catch {
      // Already closed. A failed notification must not poison the channel queue.
    }
  }

  receive(context: Context, pathGen: number, input: Bytes) {
    if (this.#closed || input.byteLength > 2016) return Promise.resolve();
    // One relay burst per channel including the active decrypt. Fail closed
    // before copying another frame. Encrypted traffic cannot be triaged here.
    const count = this.#pending.get(context.channel) ?? 0;
    if (count >= 100) {
      this.close('ProtocolError');
      return Promise.resolve();
    }
    const c = { ...context };
    const bytes = Uint8Array.from(input);
    this.#pending.set(c.channel, count + 1);
    const prior = this.#tails.get(c.channel) ?? Promise.resolve();
    const next = prior.then(() => this.#process(c, pathGen, bytes)).finally(() => {
      this.#pending.set(c.channel, this.#pending.get(c.channel)! - 1);
    });
    this.#tails.set(c.channel, next);
    return next;
  }

  #drop(n: number) {
    return this.#closed || n <= this.#max - 1024 || this.#slots[n % 1024] === n;
  }

  #dispatch(c: Context, pathGen: number, records: Batch) {
    const record = records[0]!;
    const decision = this.#budget.admit(c.channel, record, this.#now());
    if (decision === 'copy' || decision === 'expired' || decision === 'expiredAndClose') {
      this.#sink.reply?.(record, decision === 'copy' ? 'copy' : 'expired', c.channel, pathGen);
    } else if (decision === 'pauseAndClose') {
      this.#sink.deliver([{...record, action: 1, target: 0}], c.channel, pathGen);
    } else if (decision !== 'drop') {
      this.#sink.deliver(records.filter(r => this.#accept(r)), c.channel, pathGen);
    }
    if (decision === 'applyAndClose' || decision === 'pauseAndClose' || decision === 'expiredAndClose')
      return this.close('ProtocolError');
    if (record.id === 4 && record.opId === 0xffffffff) return this.close('RekeyRequired');
    this.#sink.received?.();
  }

  async #process(c: Context, pathGen: number, frame: Bytes) {
    if (this.#closed) return;
    const n = counterOf(frame);
    if (n === null || n > this.#max + 65536) return this.close('ProtocolError');
    if (this.#drop(n)) return;
    try {
      const iv = nonce(n);
      if (typeof iv === 'string') return this.close(iv);
      const bytes = await this.#open(iv, frame.subarray(0, 10), frame.subarray(10));
      if (this.#drop(n)) return;
      this.#slots[n % 1024] = n;
      this.#max = Math.max(n, this.#max);
      const budget = this.#budget.realtime(c.channel, Number(bytes[1]), this.#now());
      if (budget === 'close') return this.close('ProtocolError');
      // Authenticated traffic proves liveness even when it must not reach the control port.
      if (budget === 'drop') {
        try { this.#sink.received?.(); }
        catch { this.close('ApplicationError'); }
        return;
      }
      const records = unpack(c, bytes);
      if (!records) return this.close('ProtocolError');
      try { this.#dispatch(c, pathGen, records); }
      catch { this.close('ApplicationError'); }
    } catch {
      // Close in this continuation before other channels resume.
      this.close('ProtocolError');
    }
  }
}

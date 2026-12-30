import type { Timeline } from './timeline.ts';

interface Fault {
  delay?: number;
  duplicateAfter?: number;
  drop?: boolean;
  flipBit?: number;
  truncateTo?: number;
  concat?: Uint8Array;
  splitAt?: number;
}

type Packet = { bytes: Uint8Array; arrived: boolean; splitAt: number | undefined };
type Ordered = { name: string; bytesPerMs: number };

function checkSplit(split: number | undefined, length: number): void {
  if (split !== undefined && (!Number.isSafeInteger(split) || split <= 0 || split >= length)) {
    throw new RangeError('invalid frame split');
  }
}

/** One directed hop. A cut affects transit only. Once posted to the receiver,
 * a message can still run after revocation or a socket close. */
export class Link {
  readonly #sim: Timeline;
  readonly #path: string;
  readonly #target: string;
  readonly #receive: (packet: Uint8Array) => void;
  #cut: 'lose' | 'hold' | undefined;
  readonly #transit = new Set<Packet>();
  readonly #posted: (() => void)[] = [];
  #closed = false;
  #recovering = false;
  readonly #rate: number | undefined;
  #available = 0;

  constructor(sim: Timeline, path: string | Ordered, target: string, receive: (packet: Uint8Array) => void) {
    this.#sim = sim;
    this.#path = typeof path === 'string' ? path : path.name;
    if (typeof path !== 'string') {
      if (!Number.isFinite(path.bytesPerMs) || path.bytesPerMs <= 0) throw new RangeError('invalid bandwidth');
      this.#rate = path.bytesPerMs;
    }
    this.#target = target;
    this.#receive = receive;
  }

  partition(cut: boolean, mode: 'lose' | 'hold' = 'lose'): void {
    this.#cut = cut ? mode : undefined;
    if (cut) {
      this.#recovering = mode === 'hold';
      if (mode === 'lose') {
        this.#transit.clear();
        this.#available = 0;
      }
    } else this.#release();
  }

  close(notify: () => void): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#transit.clear();
    this.#dispatch(notify);
  }

  // Inject at the receiving boundary, independently of the simulated path.
  inject(bytes: Uint8Array): void {
    if (this.#closed) return;
    const snapshot = new Uint8Array(bytes);
    this.#dispatch(() => this.#receive(snapshot));
  }

  #snapshot(bytes: Uint8Array, fault: Fault): Uint8Array {
    const size = fault.truncateTo ?? bytes.length;
    if (!Number.isSafeInteger(size) || size < 0 || size > bytes.length) throw new RangeError('invalid length');
    const packet = new Uint8Array(size + (fault.concat?.length ?? 0));
    packet.set(bytes.subarray(0, size));
    if (fault.concat) packet.set(fault.concat, size);
    const bit = fault.flipBit;
    if (bit !== undefined) {
      if (!Number.isSafeInteger(bit) || bit < 0 || bit >= packet.length * 8) throw new RangeError('invalid bit');
      const view = new DataView(packet.buffer);
      const index = Math.floor(bit / 8);
      view.setUint8(index, view.getUint8(index) ^ (1 << (bit % 8)));
    }
    return packet;
  }

  send(bytes: Uint8Array, fault: Fault = {}): void {
    if (this.#closed || this.#cut === 'lose' || fault.drop) return;
    const packet = this.#snapshot(bytes, fault);
    const delay = fault.delay ?? 0;
    if (!Number.isSafeInteger(delay) || delay < 0) throw new RangeError('invalid delay');
    const gap = fault.duplicateAfter;
    if (gap !== undefined && (!Number.isSafeInteger(gap) || gap < 0 || !Number.isSafeInteger(delay + gap))) {
      throw new RangeError('invalid duplicate delay');
    }
    const split = fault.splitAt;
    checkSplit(split, packet.length);
    this.#queue(packet, delay, split);
    if (gap !== undefined) this.#queue(packet.slice(), delay + gap, split);
  }

  #queue(bytes: Uint8Array, delay: number, splitAt: number | undefined) {
    if (this.#rate !== undefined) {
      const now = this.#sim.now(this.#path);
      this.#available = Math.max(now, this.#available) + bytes.length / this.#rate;
      delay += Math.ceil(this.#available - now);
    }
    const packet = { bytes, arrived: false, splitAt };
    this.#transit.add(packet);
    this.#sim.after(this.#path, delay, () => {
      if (!this.#transit.has(packet)) return;
      packet.arrived = true;
      if (this.#recovering || this.#rate !== undefined) this.#release();
      else this.#post(packet);
    }, 'event');
  }

  #release(): void {
    if (this.#cut || (!this.#recovering && this.#rate === undefined)) return;
    for (const packet of this.#transit) {
      if (!packet.arrived) return;
      this.#post(packet);
    }
    this.#recovering = false;
  }

  #post(packet: Packet): void {
    this.#transit.delete(packet);
    const { bytes, splitAt } = packet;
    if (splitAt === undefined) this.#dispatch(() => this.#receive(bytes));
    else {
      this.#dispatch(() => this.#receive(bytes.slice(0, splitAt)));
      this.#dispatch(() => this.#receive(bytes.slice(splitAt)));
    }
  }

  #dispatch(event: () => void): void {
    this.#posted.push(event);
    this.#sim.deliver(this.#target, () => this.#posted.shift()?.());
  }
}

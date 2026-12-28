/** Deterministic byte delivery for one direction of the simulated link. */
import './marker.ts';
import type { ByteSelector, Direction, Fault, FaultPlan } from './faultPlan.ts';

export { NO_FAULTS, validateFaultPlan, type ByteSelector, type Direction, type Fault, type FaultPlan } from './faultPlan.ts';

/** What happens to one byte crossing the link. */
export interface ByteFate {
  /** Bytes actually delivered (empty when dropped, two when duplicated). */
  readonly deliver: readonly number[];
  /** The link must go down before this byte. */
  readonly disconnect: boolean;
  /** Toward the device only: the ring loses this byte (forced overrun). */
  readonly overrun: boolean;
  /** Transcript notes for the faults that acted. */
  readonly notes: readonly string[];
}

/** Selects and applies the byte faults of one direction. */
export class ByteFaults {
  readonly #faults: readonly Fault[];
  readonly #direction: Direction;
  readonly #rng: { chance(p: number): boolean; int(n: number): number };
  #index = 0;

  constructor(plan: FaultPlan, direction: Direction, rng: { chance(p: number): boolean; int(n: number): number }) {
    this.#faults = plan.faults;
    this.#direction = direction;
    this.#rng = rng;
  }

  /** Index the next byte will get. */
  get index(): number {
    return this.#index;
  }

  /** Extra latency for a byte sent at `t` (relative ms). */
  latencyAt(t: number): number {
    let extra = 0;
    for (const f of this.#faults) {
      if (f.kind === 'latency' && f.direction === this.#direction && t >= f.fromMs && t < f.toMs) extra += f.extraMs;
    }
    return extra;
  }

  /** Decide the fate of the next byte. Advances the byte index and the RNG deterministically. */
  next(byte: number): ByteFate {
    const i = this.#index++;
    const notes: string[] = [];
    let disconnect = false;
    let overrun = false;
    let dropped = false;
    let duplicated = false;
    let value = byte;
    for (const f of this.#faults) {
      switch (f.kind) {
        case 'disconnect':
          if (f.direction === this.#direction && f.atByte === i) {
            disconnect = true;
            notes.push(`disconnect before ${this.#direction} byte ${i}`);
          }
          break;
        case 'drop':
        case 'corrupt':
        case 'duplicate':
          if (f.direction !== this.#direction || !this.#selected(f.select, i)) break;
          if (f.kind === 'drop') {
            dropped = true;
            notes.push(`drop ${this.#direction} byte ${i} (0x${hex(byte)})`);
          } else if (f.kind === 'corrupt') {
            const mask = f.xor ?? 1 << this.#rng.int(8);
            value ^= mask;
            notes.push(`corrupt ${this.#direction} byte ${i} 0x${hex(byte)} -> 0x${hex(value)}`);
          } else {
            duplicated = true;
            notes.push(`duplicate ${this.#direction} byte ${i} (0x${hex(byte)})`);
          }
          break;
        case 'ringOverrun':
          if (this.#overrun(f, i)) {
            overrun = true;
            notes.push(`ring overrun loses toDevice byte ${i} (0x${hex(byte)})`);
          }
          break;
        default:
          break;
      }
    }
    const deliver = deliveredBytes(value, { dropped, disconnect, duplicated });
    return { deliver, disconnect, overrun, notes };
  }

  #overrun(f: Extract<Fault, { kind: 'ringOverrun' }>, i: number): boolean {
    return this.#direction === 'toDevice' && i >= f.atByte && i < f.atByte + (f.count ?? 1);
  }

  #selected(s: ByteSelector, i: number): boolean {
    if ('at' in s) return s.at.includes(i);
    const inWindow = (s.fromByte === undefined || i >= s.fromByte) && (s.toByte === undefined || i < s.toByte);
    // Only bytes inside the window consume a draw, so a window never shifts the draws of other bytes.
    return inWindow && this.#rng.chance(s.probability);
  }
}

function hex(b: number): string {
  return b.toString(16).padStart(2, '0');
}

function deliveredBytes(value: number, flags: { dropped: boolean; disconnect: boolean; duplicated: boolean }): number[] {
  if (flags.dropped || flags.disconnect) return [];
  return flags.duplicated ? [value, value] : [value];
}

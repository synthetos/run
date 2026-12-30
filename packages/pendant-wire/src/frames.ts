import { buckets, pack, type Context } from './packing.ts';
import { frameLimit } from './frameLimit.ts';

export type Bytes = Uint8Array<ArrayBuffer>;
export type Transform = (iv: Bytes, aad: Bytes, data: Bytes) => Promise<Bytes>;

function counted(length: number, counter: number) {
  if (!Number.isInteger(counter) || counter < 0 || counter >= frameLimit) return 'RekeyRequired' as const;
  const data = new Uint8Array(length);
  new DataView(data.buffer).setUint32(length - 4, counter);
  return data;
}
export const nonce = (counter: number) => counted(12, counter);

export function header(counter: number) {
  const bytes = counted(10, counter);
  if (typeof bytes === 'string') return bytes;
  bytes.set([2, 32]);
  return bytes;
}

export function counterOf(frame: Bytes) {
  if (!buckets.some(b => b + 26 === frame.length)) return null;
  const view = new DataView(frame.buffer, frame.byteOffset, frame.length);
  if (view.getUint16(0) !== 0x0220 || view.getUint32(2) !== 0) return null;
  return view.getUint32(6);
}

export type SendEnd = 'RekeyRequired' | 'SealFailed';
// One sender per direction and session. Never retry a failed seal with the same nonce.
export class Sender {
  #next = 0;
  readonly #seal: Transform;
  readonly #end: (reason: SendEnd) => void;
  #closed?: SendEnd;
  constructor(seal: Transform, end: (reason: SendEnd) => void = () => {}) {
    this.#seal = seal;
    this.#end = end;
  }

  #close(reason: SendEnd) {
    if (this.#closed) return this.#closed;
    this.#closed = reason;
    try { this.#end(reason); } catch { /* already closed */ }
    return reason;
  }

  async send(context: Context, records: readonly unknown[]): Promise<Bytes | SendEnd | 'InvalidFrame'> {
    if (this.#closed) return this.#closed;
    if (this.#next >= frameLimit) return this.#close('RekeyRequired');
    const data = pack(context, records);
    if (!data) return 'InvalidFrame';
    const seq = this.#next++;
    const aad = header(seq);
    const iv = nonce(seq);
    if (typeof aad === 'string' || typeof iv === 'string') return this.#close('RekeyRequired');
    let sealed: Bytes;
    try { sealed = await this.#seal(iv, aad, data); }
    catch { return this.#close('SealFailed'); }
    if (this.#closed) return this.#closed;
    const frame = new Uint8Array(10 + sealed.length);
    frame.set(aad);
    frame.set(sealed, 10);
    return frame;
  }
}

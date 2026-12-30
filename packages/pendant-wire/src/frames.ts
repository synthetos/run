import { buckets, pack, type Context } from './packing.ts';

export type Bytes = Uint8Array<ArrayBuffer>;
export type Transform = (iv: Bytes, aad: Bytes, data: Bytes) => Promise<Bytes>;

function counted(length: number, counter: number) {
  if (!Number.isInteger(counter) || counter < 0 || counter >= 2 ** 32) throw new RangeError();
  const data = new Uint8Array(length);
  new DataView(data.buffer).setUint32(length - 4, counter);
  return data;
}
export const nonce = (counter: number) => counted(12, counter);

export function header(counter: number) {
  const bytes = counted(10, counter);
  bytes.set([2, 32]);
  return bytes;
}

export function counterOf(frame: Bytes) {
  if (!buckets.some(b => b + 26 === frame.length)) return null;
  const view = new DataView(frame.buffer, frame.byteOffset, frame.length);
  if (view.getUint16(0) !== 0x0220 || view.getUint32(2) !== 0) return null;
  return view.getUint32(6);
}

// One sender per direction and session. Never retry a failed seal with the same nonce.
export class Sender {
  #next = 0;
  readonly #seal: Transform;
  constructor(seal: Transform) { this.#seal = seal; }

  async send(context: Context, records: readonly unknown[]) {
    const data = pack(context, records);
    if (!data) return null;
    const seq = this.#next++;
    const aad = header(seq);
    const sealed = await this.#seal(nonce(seq), aad, data);
    const frame = new Uint8Array(10 + sealed.length);
    frame.set(aad);
    frame.set(sealed, 10);
    return frame;
  }
}

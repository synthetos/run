import { checkVersion, type Message, parse, ProtocolFault, type Side, type Watch } from './messages.ts';

type Bytes = Uint8Array<ArrayBuffer>;
const LIMIT = 2048;
const HEADER = 6;
const TAG = 16;

function encode(message: Message): Bytes {
  const body = new TextEncoder().encode(JSON.stringify(message));
  if (body.length + HEADER + TAG > LIMIT) throw new Error();
  return body;
}

/** Snapshot caller-owned values before queueing, including nested coordinates. */
export function prepareWatch(input: unknown): Watch | null {
  try {
    const message = parse(input, 'pc');
    if (message.kind === 'tick') return null;
    encode(message);
    return message;
  } catch {
    return null;
  }
}

export function nextCounter(current: number): number {
  if (current >= 0xffffffff) throw new ProtocolFault('counter-exhausted');
  return current + 1;
}

function params(header: Bytes): AesGcmParams {
  const iv = new Uint8Array(12);
  iv.set(header.subarray(2), 8);
  return { name: 'AES-GCM', iv, additionalData: header, tagLength: TAG * 8 };
}

/** One per handshake. Reserve counters before awaiting. The socket serializes
 * each direction and discards the entire channel on any rejection. */
export class Frames {
  readonly #keys: Record<Side, CryptoKey>;
  readonly #self: Side;
  readonly #peer: Side;
  #out = 0;
  #in = 0;

  constructor(side: Side, keys: Record<Side, CryptoKey>) {
    this.#self = side;
    this.#peer = side === 'pc' ? 'phone' : 'pc';
    this.#keys = keys;
  }

  async seal(message: Message): Promise<Bytes> {
    const body = encode(parse(message, this.#self));
    const counter = this.#out;
    this.#out = nextCounter(counter);
    const header = new Uint8Array([1, 4, 0, 0, 0, 0]);
    new DataView(header.buffer).setUint32(2, counter);
    const ciphertext = await crypto.subtle.encrypt(params(header), this.#keys[this.#self], body);
    return new Uint8Array([...header, ...new Uint8Array(ciphertext)]);
  }

  async open(frame: Bytes): Promise<Message> {
    checkVersion(frame);
    if (frame.length < HEADER + TAG || frame.length > LIMIT) throw new Error();
    if (frame[1] !== 4) throw new Error();
    const counter = new DataView(frame.buffer, frame.byteOffset).getUint32(2);
    const next = nextCounter(this.#in);
    if (counter !== this.#in) throw new Error();
    this.#in = next;
    const body = await crypto.subtle.decrypt(params(frame.slice(0, HEADER)), this.#keys[this.#peer], frame.subarray(HEADER));
    return parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)), this.#peer);
  }
}

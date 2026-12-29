import { directions, proof, verify } from './keys.ts';
import { checkVersion, type Side } from './messages.ts';
import { Frames } from './seal.ts';

type Bytes = Uint8Array<ArrayBuffer>;
type Result = { reply?: Bytes; channel?: Frames };
const curve = { name: 'ECDH', namedCurve: 'P-256' };

async function ephemeral() {
  const pair = await crypto.subtle.generateKey(curve, false, ['deriveBits']);
  const point = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { point, privateKey: pair.privateKey };
}

function check(record: Bytes, type: number, length: number): void {
  if (record.length !== length) throw new Error();
  checkVersion(record);
  if (record[1] !== type) throw new Error();
}

async function finish(key: CryptoKey, side: Side, local: CryptoKey, transcript: Bytes) {
  const peer = side === 'pc' ? transcript.slice(66) : transcript.slice(1, 66);
  if (peer[0] !== 4) throw new Error();
  const point = await crypto.subtle.importKey('raw', peer, curve, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: point }, local, 256);
  return new Frames(side, await directions(key, transcript, new Uint8Array(shared)));
}

/** The socket owns one exchange and releases it on success or failure. */
export class Handshake {
  readonly #key: CryptoKey;
  readonly #side: Side;
  #local?: Awaited<ReturnType<typeof ephemeral>>;
  #transcript?: Bytes;
  #done = false;

  constructor(side: Side, key: CryptoKey) {
    this.#side = side;
    this.#key = key;
  }

  async start(): Promise<Bytes> {
    if (this.#side !== 'pc' || this.#local) throw new Error();
    this.#local = await ephemeral();
    return new Uint8Array([1, 1, ...this.#local.point]);
  }

  async receive(record: Bytes): Promise<Result> {
    if (this.#done) throw new Error();
    if (this.#side === 'phone' && !this.#local) return this.#answer(record);
    const local = this.#local;
    if (!local) throw new Error();
    this.#done = true;
    if (this.#side === 'pc') {
      check(record, 2, 99);
      const transcript = new Uint8Array([1, ...local.point, ...record.slice(2, 67)]);
      if (!await verify(this.#key, 'phone', transcript, record.slice(67))) throw new Error();
      const channel = await finish(this.#key, 'pc', local.privateKey, transcript);
      const reply = new Uint8Array([1, 3, ...await proof(this.#key, 'pc', transcript)]);
      return { reply, channel };
    }
    check(record, 3, 34);
    const transcript = this.#transcript;
    if (!transcript || !await verify(this.#key, 'pc', transcript, record.slice(2))) throw new Error();
    return { channel: await finish(this.#key, 'phone', local.privateKey, transcript) };
  }

  async #answer(record: Bytes): Promise<Result> {
    check(record, 1, 67);
    if (record[2] !== 4) throw new Error();
    this.#local = await ephemeral();
    this.#transcript = new Uint8Array([1, ...record.slice(2), ...this.#local.point]);
    const signature = await proof(this.#key, 'phone', this.#transcript);
    return { reply: new Uint8Array([1, 2, ...this.#local.point, ...signature]) };
  }
}

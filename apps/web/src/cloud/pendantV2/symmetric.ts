import { aes, digest, hkdf, type Bytes } from './crypto.ts';

// Noise rev 34 §§5, 9. XX message 3 encrypts the initiator static with
// nonce 1 on the key that protected the message 2 payload.
export class Symmetric {
  #n = 0;
  #ck = new Uint8Array(32);
  #h: Bytes;
  #cipher?: Awaited<ReturnType<typeof aes>> | undefined;

  constructor(pair: boolean) {
    const name = pair ? 'XXpsk0' : 'KK';
    this.#ck.set(new TextEncoder().encode('Noise_' + name + '_P256_AESGCM_SHA256'));
    this.#h = this.#ck.slice();
  }

  async hash(data: Bytes) {
    this.#h = await digest(new Uint8Array([...this.#h, ...data]));
  }

  async mix(input: Bytes, psk = false) {
    const out = await hkdf(input, this.#ck, new Uint8Array(), psk ? 96 : 64);
    try {
      this.#ck.set(out.subarray(0, 32));
      if (psk) await this.hash(out.subarray(32, 64));
      this.#cipher = await aes(out.subarray(-32));
      this.#n = 0;
    } finally {
      out.fill(0);
    }
  }

  async crypt(write: boolean, input: Bytes) {
    const cipher = this.#cipher;
    if (!cipher) throw new Error();
    const iv = new Uint8Array(12);
    new DataView(iv.buffer).setUint32(8,this.#n++);
    const output = await cipher[write ? 'seal' : 'open'](iv, this.#h, input);
    await this.hash(write ? output : input);
    return output;
  }

  async split() {
    const out = await hkdf(new Uint8Array(), this.#ck, new Uint8Array(), 64);
    const result = { h: this.#h.slice(), k1: out.slice(0,32), k2: out.slice(32) };
    out.fill(0);
    return result;
  }

  clear() {
    this.#ck.fill(0);
    this.#cipher = undefined;
  }
}

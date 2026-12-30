// Only public points cross the adapter boundary in raw form for ECDH.
export type Bytes = Uint8Array<ArrayBuffer>;
const subtle = crypto.subtle;
const curve = { name: 'ECDH', namedCurve: 'P-256' };

export function fresh(size: number) {
  return crypto.getRandomValues(new Uint8Array(size));
}

export async function generate() {
  const pair = await subtle.generateKey(curve, false, ['deriveBits']);
  const pub = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  return { key: pair.privateKey, pub };
}

export async function agree(key: CryptoKey, point: Bytes) {
  if (point.length !== 65 || point[0] !== 4) throw new RangeError();
  const peer = await subtle.importKey('raw', point, curve, false, []);
  return new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: peer }, key, 256));
}

export async function digest(data: Bytes) {
  return new Uint8Array(await subtle.digest('SHA-256', data));
}

export async function hmac(raw: Bytes, data: Bytes) {
  const algo = { name: 'HMAC', hash: 'SHA-256' };
  const key = await subtle.importKey('raw', raw, algo, false, ['sign']);
  return new Uint8Array(await subtle.sign(algo, key, data));
}

export async function hkdf(raw: Bytes, salt: Bytes, info: Bytes, size: number) {
  const key = await subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits']);
  const algo = { name: 'HKDF', hash: 'SHA-256', salt, info };
  return new Uint8Array(await subtle.deriveBits(algo, key, size * 8));
}

function params(iv: Bytes, additionalData: Bytes) {
  if (iv.length !== 12) throw new RangeError();
  return { name: 'AES-GCM', iv, additionalData, tagLength: 128 };
}

export async function aes(raw: Bytes) {
  if (raw.length !== 32) throw new RangeError();
  const key = await subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async seal(iv: Bytes, aad: Bytes, data: Bytes) {
      return new Uint8Array(await subtle.encrypt(params(iv, aad), key, data));
    },
    async open(iv: Bytes, aad: Bytes, data: Bytes) {
      return new Uint8Array(await subtle.decrypt(params(iv, aad), key, data));
    },
  };
}

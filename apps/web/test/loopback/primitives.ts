type Bytes = Uint8Array<ArrayBuffer>;

export function fresh(size: number) {
  return crypto.getRandomValues(new Uint8Array(size));
}

export async function hmac(raw: Bytes, data: Bytes) {
  const algo = { name: 'HMAC', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('raw', raw, algo, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign(algo, key, data));
}

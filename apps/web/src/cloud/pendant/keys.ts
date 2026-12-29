import type { Side } from './messages.ts';

type Bytes = Uint8Array<ArrayBuffer>;
const ascii = (value: string) => new TextEncoder().encode(value);

function token(bytes: Bytes): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function hash(bytes: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

async function mac(key: CryptoKey, data: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, data));
}

/** Takes ownership of the QR bytes. The page must retire its displayed copy on join. */
export async function credentials(bytes: Bytes) {
  if (bytes.length !== 32) throw new Error();
  const pending = crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  bytes.fill(0);
  const key = await pending;
  const join = await mac(key, ascii('join'));
  const digest = await hash(join);
  const room = await hash(new Uint8Array([...ascii('run-pendant room'), ...digest]));
  return { key, room: token(room.slice(0, 16)), pc: token(digest), phone: token(join) };
}

function labelled(label: string, transcript: Bytes): Bytes {
  return new Uint8Array([...ascii(label), ...transcript]);
}

export function proof(key: CryptoKey, side: Side, transcript: Bytes) {
  return mac(key, labelled(side, transcript));
}

export function verify(key: CryptoKey, side: Side, transcript: Bytes, signature: Bytes) {
  return crypto.subtle.verify('HMAC', key, signature, labelled(side, transcript));
}

export async function directions(key: CryptoKey, transcript: Bytes, shared: Bytes) {
  const material = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  shared.fill(0);
  const salt = await mac(key, labelled('salt', transcript));
  const derive = (side: Side) => crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: ascii(side) },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
  return { pc: await derive('pc'), phone: await derive('phone') };
}

import { describe, expect, it } from 'vitest';
import { credentials, directions, proof } from '../src/cloud/pendant/keys.ts';
import { Handshake } from '../src/cloud/pendant/handshake.ts';
import { Frames, nextCounter } from '../src/cloud/pendant/seal.ts';
import { parse } from '../src/cloud/pendant/messages.ts';
import fixture from './fixtures/pendant-v1.json';

const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (v) => Number.parseInt(v, 16));
const encode = (bytes: Uint8Array) => Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('');
const secret = () => hex(fixture.secretHex);
const tick = { kind: 'tick' } as const;

async function exchange(other = secret()) {
  const pc = new Handshake('pc', (await credentials(secret())).key);
  const phone = new Handshake('phone', (await credentials(other)).key);
  const hello = await pc.start();
  const answer = await phone.receive(hello);
  if (!answer.reply) throw new Error();
  const finish = await pc.receive(answer.reply);
  if (!finish.channel || !finish.reply) throw new Error();
  const ready = await phone.receive(finish.reply);
  if (!ready.channel) throw new Error();
  return { pc: finish.channel, phone: ready.channel };
}

describe('pendant v1', () => {
  it('consumes exactly 32 bytes and binds the room to the relay token', async () => {
    await expect(credentials(new Uint8Array(31))).rejects.toThrow();
    const bytes = secret();
    const { key, ...tokens } = await credentials(bytes);
    expect(bytes).toEqual(new Uint8Array(32));
    expect(key.extractable).toBe(false);
    expect(tokens).toEqual(fixture.tokens);
  });

  it.each(['pc', 'phone'] as const)('checks the fixture ECDH input for %s', async (side) => {
    const curve = { name: 'ECDH', namedCurve: 'P-256' };
    const base64 = (bytes: Uint8Array) =>
      btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
    const local = fixture[side];
    const point = hex(local.pointHex);
    const jwk = {
      kty: 'EC', crv: curve.namedCurve, x: base64(point.slice(1, 33)), y: base64(point.slice(33)),
      d: base64(hex(local.privateScalar.toString(16).padStart(64, '0'))),
    };
    const privateKey = await crypto.subtle.importKey('jwk', jwk, curve, false, ['deriveBits']);
    const peer = fixture[side === 'pc' ? 'phone' : 'pc'];
    const publicKey = await crypto.subtle.importKey('raw', hex(peer.pointHex), curve, false, []);
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256);
    expect(encode(new Uint8Array(shared))).toBe(fixture.sharedHex);
  });

  it('pins the complete handshake records and the second PC record', async () => {
    const { pc, phone, records } = fixture;
    expect(records.hello).toBe('0101' + pc.pointHex);
    expect(records.answer).toBe('0102' + phone.pointHex + phone.proofHex);
    expect(records.finish).toBe('0103' + pc.proofHex);
    const { key } = await credentials(secret());
    const transcript = new Uint8Array([1, ...hex(pc.pointHex), ...hex(phone.pointHex)]);
    const keys = await directions(key, transcript, hex(fixture.sharedHex));
    const receiver = new Frames('phone', keys);
    expect(await receiver.open(hex(pc.frameHex))).toEqual(tick);
    expect(await receiver.open(hex(records.status))).toEqual(JSON.parse(records.statusPlaintext));
    for (const bad of fixture.rejectPcFirstHex) {
      await expect(new Frames('phone', keys).open(hex(bad))).rejects.toThrow();
    }
  });

  it('pins transcript proofs and both first records for fixed P-256 keys', async () => {
    const transcript = new Uint8Array([fixture.version, ...hex(fixture.pc.pointHex), ...hex(fixture.phone.pointHex)]);
    const { key } = await credentials(secret());
    const keys = await directions(key, transcript, hex(fixture.sharedHex));
    const text = new TextEncoder();
    const salt = await crypto.subtle.sign('HMAC', key, new Uint8Array([...text.encode('salt'), ...transcript]));
    const material = await crypto.subtle.importKey('raw', hex(fixture.sharedHex), 'HKDF', false, ['deriveBits']);
    expect(JSON.stringify(tick)).toBe(fixture.plaintext);
    for (const side of ['pc', 'phone'] as const) {
      const expected = fixture[side];
      const params = { name: 'HKDF', hash: 'SHA-256', salt, info: text.encode(side) };
      const raw = await crypto.subtle.deriveBits(params, material, 256);
      expect.soft(encode(new Uint8Array(raw))).toBe(expected.keyHex);
      expect(keys[side].extractable).toBe(false);
      expect(encode(await proof(key, side, transcript))).toBe(expected.proofHex);
      expect(encode(await new Frames(side, keys).seal(tick))).toBe(expected.frameHex);
    }
  });

});

describe('pendant records', () => {
  it('round trips and rejects reflection and replay', async () => {
    const { pc, phone } = await exchange();
    const frame = await pc.seal(tick);
    await expect(pc.open(frame)).rejects.toThrow();
    expect(await phone.open(frame)).toEqual(tick);
    await expect(phone.open(frame)).rejects.toThrow();
  });

  it.each(['tamper', 'truncate', 'gap', 'version', 'type', 'oversize'])('rejects %s', async (fault) => {
    const { pc, phone } = await exchange();
    let frame = await pc.seal(tick);
    if (fault === 'tamper') frame[6] = 255 - Number(frame[6]);
    if (fault === 'truncate') frame = frame.slice(0, 12);
    if (fault === 'gap') frame = await pc.seal(tick);
    if (fault === 'version') frame[0] = 2;
    if (fault === 'type') frame[1] = 1;
    if (fault === 'oversize') frame = new Uint8Array(2049).fill(1);
    await expect(phone.open(frame)).rejects.toThrow();
  });

  it('refuses to advance either direction through the reserved maximum', () => {
    const exhausted = nextCounter(0xfffffffe);
    expect(exhausted).toBe(0xffffffff);
    expect(() => nextCounter(exhausted)).toThrow(expect.objectContaining({ reason: 'counter-exhausted' }));
  });

});

describe('pendant input checks', () => {
  it('rejects non-SEC1 point prefixes even in authenticated messages', async () => {
    const { key } = await credentials(secret());
    const pc = new Handshake('pc', key);
    const phone = new Handshake('phone', key);
    const hello = await pc.start();
    const bad = hello.slice();
    bad[2] = 3;
    await expect(phone.receive(bad)).rejects.toThrow();
    const point = bad.slice(2);
    const signature = await proof(key, 'phone', new Uint8Array([1, ...hello.slice(2), ...point]));
    await expect(pc.receive(new Uint8Array([1, 2, ...point, ...signature]))).rejects.toThrow();
  });

  it('rejects a correctly MACed uncompressed off-curve point', async () => {
    const { key } = await credentials(secret());
    const pc = new Handshake('pc', key);
    const hello = await pc.start();
    const point = new Uint8Array(65);
    point[0] = 4;
    const signature = await proof(key, 'phone', new Uint8Array([1, ...hello.slice(2), ...point]));
    await expect(pc.receive(new Uint8Array([1, 2, ...point, ...signature]))).rejects.toMatchObject({ name: 'DataError' });
  });

  it('requires matching secrets', async () => {
    await expect(exchange(new Uint8Array(32))).rejects.toThrow();
  });

  it('rejects unsolicited, malformed and forged handshake records', async () => {
    const { key } = await credentials(secret());
    const pc = new Handshake('pc', key);
    const phone = new Handshake('phone', key);
    await expect(phone.start()).rejects.toThrow();
    await expect(pc.receive(secret())).rejects.toThrow();
    const hello = await pc.start();
    await expect(pc.start()).rejects.toThrow();
    await expect(phone.receive(new Uint8Array())).rejects.toThrow();
    await expect(phone.receive(hello.slice(1))).rejects.toThrow();
    const wrongType = hello.slice();
    wrongType[1] = 2;
    await expect(phone.receive(wrongType)).rejects.toThrow();
    const { reply } = await phone.receive(hello);
    if (!reply) throw new Error();
    const finish = await pc.receive(reply);
    if (!finish.reply) throw new Error();
    finish.reply.fill(0, 2);
    await expect(phone.receive(finish.reply)).rejects.toThrow();
    await expect(pc.receive(reply)).rejects.toThrow();
  });

  it('requires a known state, finite coordinates and own fields', () => {
    const status = { kind: 'status', state: 'running', position: null, progress: 25 };
    expect(parse(status, 'pc')).toEqual(status);
    expect(() => parse({ ...status, state: 'custom' }, 'pc')).toThrow();
    expect(() => parse({ ...status, position: new Array(3) }, 'pc')).toThrow();
    const inherited = Object.assign(Object.create({ kind: 'log' }) as object, { line: 'ok', other: 1 });
    expect(() => parse(inherited, 'pc')).toThrow();
  });

  it('limits phone traffic to ticks and validates the entire watch grammar', async () => {
    const { pc, phone } = await exchange();
    const status = { kind: 'status', state: 'idle', position: [1, 2, 3], progress: null } as const;
    expect(await phone.open(await pc.seal(status))).toEqual(status);
    await expect(phone.seal(status)).rejects.toThrow();
    await expect(pc.seal({ kind: 'log', line: 'a'.repeat(2048) })).rejects.toThrow();
    for (const value of [null, [], { kind: 'stop' }, { ...tick, extra: true }, { ...status, position: [1] },
      { ...status, progress: 101 }, { kind: 'log', line: 1 }]) {
      expect(() => parse(value, 'pc')).toThrow();
    }
  });
});

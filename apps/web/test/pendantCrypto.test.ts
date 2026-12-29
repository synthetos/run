import { describe, expect, it } from 'vitest';
import { credentials, directions, proof } from '../src/cloud/pendant/keys.ts';
import { Handshake } from '../src/cloud/pendant/handshake.ts';
import { Frames } from '../src/cloud/pendant/seal.ts';
import { parse } from '../src/cloud/pendant/messages.ts';

const secret = () => Uint8Array.from({ length: 32 }, (_, i) => i);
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
    expect(tokens).toEqual({
      pc: 'bIg4oFRR8_uF5ER4XV4PkvAOAkaP8xEcBlYk00CwB2U',
      phone: 'DYqj78wkI0h_VpqeEXpRE7RKBoZRaLeZA_OMjQ66rsQ',
      room: 'HkJbaNSsIFsixqutawsK4A',
    });
  });

  it('pins transcript proofs and both first records for fixed P-256 keys', async () => {
    // Private scalars 1 and 2. ECDH x is the x coordinate of 2G.
    const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (v) => Number.parseInt(v, 16));
    const pc = hex('046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296' +
      '4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5');
    const phone = hex('047cf27b188d034f7e8a52380304b51ac3c08969e277f21b35a60b48fc47669978' +
      '07775510db8ed040293d9ac69f7430dbba7dade63ce982299e04b79d227873d1');
    const transcript = new Uint8Array([1, ...pc, ...phone]);
    const { key } = await credentials(secret());
    const keys = await directions(key, transcript, phone.slice(1, 33));
    const vector = async (side: 'pc' | 'phone') => [
      ...await proof(key, side, transcript), ...await new Frames(side, keys).seal(tick),
    ].map((n) => n.toString(16).padStart(2, '0')).join('');
    expect([await vector('pc'), await vector('phone')]).toEqual([
      '73924ed5358a82fd5a085ca93369cd055d8471e6b9cb8300866e2ac9c5b8c454' +
      '010400000000eaf1504fef74bebec74bd05d83e1d7a2ab647b813c0976e4f75219454e3236',
      'b65d72f6f0b63c95a5702171531990d4ba9b428dc08c429a589a00e037751afe' +
      '010400000000c946243f09560ce2be86b67b9cee383a93afc4a9b39a145a1514386442ca8e',
    ]);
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
    if (fault === 'oversize') frame = new Uint8Array(2049);
    await expect(phone.open(frame)).rejects.toThrow();
  });

  it('refuses exhaustion in either direction', async () => {
    const { key } = await credentials(secret());
    const keys = await directions(key, secret(), secret());
    const pc = new Frames('pc', keys, 0xfffffffe);
    const phone = new Frames('phone', keys, 0xfffffffe);
    const last = await pc.seal(tick);
    expect(await phone.open(last)).toEqual(tick);
    await expect(pc.seal(tick)).rejects.toMatchObject({ reason: 'counter-exhausted' });
    last.fill(255, 2, 6);
    await expect(phone.open(last)).rejects.toMatchObject({ reason: 'counter-exhausted' });
  });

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

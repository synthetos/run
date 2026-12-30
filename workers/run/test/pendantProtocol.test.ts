import { parsePendantPath } from '../src/pendantProtocolV2.ts';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { frameVerdict, joinHashOf, notice, PING, PONG, roomFor, sameHash } from '../src/pendantProtocol.ts';
import { MAX_FRAME_BYTES } from '../src/pendantLimits.ts';
import { bytes, joinPair } from './pendantHarness.ts';

describe('frames', () => {
  it('relays binary frames up to the limit and refuses text or larger frames', () => {
    expect(MAX_FRAME_BYTES).toBe(2048);
    expect(frameVerdict(bytes(1))).toBe('relay');
    expect(frameVerdict(bytes(MAX_FRAME_BYTES))).toBe('relay');
    expect(frameVerdict(bytes(MAX_FRAME_BYTES + 1))).toBe('too-large');
    expect(frameVerdict('hello')).toBe('text');
  });

  it('notices are small JSON text frames, so a client can always tell them from relayed binary frames', () => {
    // Every notice carries the relay's clock (`at`, ms); join notices also say when the peer connected.
    expect(JSON.parse(notice('peer-absent', 1000))).toEqual({ relay: 'peer-absent', at: 1000 });
    expect(JSON.parse(notice('join-refused', 1000))).toEqual({ relay: 'join-refused', at: 1000 });
    expect(JSON.parse(notice('peer-joined', 2000, 2000))).toEqual({ relay: 'peer-joined', at: 2000, peerSince: 2000 });
    expect(JSON.parse(notice('joined', 2000, 1000))).toEqual({ relay: 'joined', at: 2000, peerSince: 1000 });
  });

  it('a client may ping the relay for link timing without waking the room (Hibernation auto-response)', () => {
    expect(PING).toBe('ping');
    expect(PONG).toBe('pong');
  });
});

describe('the join hash: the Worker hashes the phone\'s value, the room compares hashes', () => {
  it('is the base64url SHA-256 of the join value\'s 32 bytes', async () => {
    const { join, hash } = await joinPair(5);
    expect(await joinHashOf(join)).toBe(hash);
    expect(await joinHashOf((await joinPair(6)).join)).not.toBe(hash);
    expect(await joinHashOf('not-base64url!')).toBeNull();
  });

  it('compares two hashes exactly', async () => {
    const { hash } = await joinPair(5);
    const other = await joinPair(6);
    expect(sameHash(hash, hash)).toBe(true);
    expect(sameHash(other.hash, hash)).toBe(false);
    expect(sameHash(hash.slice(1), hash)).toBe(false);
    expect(sameHash('', '')).toBe(false);
  });
});

describe('the room id is bound to the join hash', () => {
  it('is the first 16 bytes of SHA-256("run-pendant room" || hash bytes), base64url', async () => {
    const { hash } = await joinPair(5);
    const expected = createHash('sha256').update(Buffer.concat([Buffer.from('run-pendant room', 'utf8'), Buffer.from(hash, 'base64url')])).digest().subarray(0, 16).toString('base64url');
    expect(await roomFor(hash)).toBe(expected);
    expect(parsePendantPath(`/api/pendant/p/${expected}/pc`)).not.toBeNull();
    expect(await roomFor((await joinPair(6)).hash)).not.toBe(expected);
    expect(await roomFor('short')).toBeNull();
  });
});

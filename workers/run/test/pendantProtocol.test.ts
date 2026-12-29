import { describe, expect, it } from 'vitest';
import { frameVerdict, joinMatches, notice, offeredToken, parsePendantPath, PENDANT_PROTOCOL, PING, PONG } from '../src/pendantProtocol.ts';
import { MAX_FRAME_BYTES } from '../src/pendantLimits.ts';
import { bytes, joinPair, ROOM } from './pendantHarness.ts';

describe('pendant paths', () => {
  it('accepts exactly /api/pendant/<16-byte base64url room>/<pc|phone>', () => {
    expect(parsePendantPath(`/api/pendant/${ROOM}/pc`)).toEqual({ room: ROOM, side: 'pc' });
    expect(parsePendantPath(`/api/pendant/${ROOM}/phone`)).toEqual({ room: ROOM, side: 'phone' });
  });

  it.each([
    '/api/pendant',
    '/api/pendant/',
    // The pendant page's own paths are not the relay's.
    '/pendant',
    '/pendant/',
    `/pendant/${ROOM}/pc`,
    `/api/pendant/${ROOM}`,
    `/api/pendant/${ROOM}/`,
    `/api/pendant/${ROOM}/tablet`,
    `/api/pendant/${ROOM}/pc/`,
    `/api/pendant/${ROOM}/pc/x`,
    `/api/pendant/${ROOM.slice(1)}/pc`,
    `/api/pendant/${ROOM}A/pc`,
    // Not canonical: the last character carries stray low bits.
    `/api/pendant/${ROOM.slice(0, -1)}x/pc`,
    `/api/pendant/${ROOM.slice(0, -1)}%2F/pc`,
    `/api/pendant//${ROOM}/pc`,
  ])('refuses %s', (path) => {
    expect(parsePendantPath(path)).toBeNull();
  });
});

describe('the offered subprotocols carry the token', () => {
  it('reads "run-pendant.v1, <43-character token>"', async () => {
    const { join } = await joinPair();
    expect(PENDANT_PROTOCOL).toBe('run-pendant.v1');
    expect(offeredToken(`run-pendant.v1, ${join}`)).toBe(join);
    expect(offeredToken(`run-pendant.v1,${join}`)).toBe(join);
  });

  it.each([
    ['missing', null],
    ['empty', ''],
    ['the name alone', 'run-pendant.v1'],
    ['another name', 'run-pendant.v2, AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'],
    ['token first', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA, run-pendant.v1'],
    ['a short token', 'run-pendant.v1, AAAA'],
    ['a non-canonical token', 'run-pendant.v1, AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB'],
    ['three values', 'run-pendant.v1, AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA, x'],
  ])('refuses %s', (_name, header) => {
    expect(offeredToken(header)).toBeNull();
  });
});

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

describe('the phone proves the join value against the hash the PC registered', () => {
  it('matches only the exact preimage', async () => {
    const { join, hash } = await joinPair(5);
    const other = await joinPair(6);
    expect(await joinMatches(join, hash)).toBe(true);
    expect(await joinMatches(other.join, hash)).toBe(false);
    // The hash itself is not a join value.
    expect(await joinMatches(hash, hash)).toBe(false);
    expect(await joinMatches('not-base64url!', hash)).toBe(false);
  });
});

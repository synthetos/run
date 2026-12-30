import { expect, it } from 'vitest';
import { notice, offeredToken, parseNotice, parsePendantPath, PENDANT_PROTOCOL, PING, PONG } from '../src/pendantProtocolV2.ts';

const room = 'Q8MOOTHclaSJzVCNbJvKwg';
const token = 'A'.repeat(43);

it('distinguishes pairing from standing rooms and both sides', () => {
  for (const side of ['pc', 'phone']) {
    for (const [segment, kind] of [['p', 'pair'], ['s', 'session']]) {
      const path = '/api/pendant/' + segment + '/' + room + '/' + side;
      expect(parsePendantPath(path)).toEqual({ kind, room, side });
      for (const extra of ['/', '/pc', '?k=1', '#', '\n']) expect(parsePendantPath(path + extra)).toBeNull();
    }
  }
});
it('rejects legacy, malformed, noncanonical and unrelated paths', () => {
  for (const part of [room, 't/' + room, 'p//'+room, 's/'+room+'=', 'p/'+room.slice(1),
    's/'+room.slice(0,-1)+'h', 'p/'+room.slice(1)+'%', 'P/'+room]) {
    expect(parsePendantPath('/api/pendant/' + part + '/pc')).toBeNull();
  }
  expect(parsePendantPath('/api/pendant/p/'+room+'/tablet')).toBeNull();
  expect(parsePendantPath('/p/'+room+'/pc')).toBeNull();
});

it('accepts only v2 followed by one canonical 32-byte token and HTTP optional whitespace', () => {
  expect(PENDANT_PROTOCOL).toBe('run-pendant.v2');
  for (const space of ['', ' ', '\t']) {
    expect(offeredToken(space + PENDANT_PROTOCOL + space + ',' + space + token + space)).toBe(token);
  }
  for (const value of [null, '', token, PENDANT_PROTOCOL, 'run-pendant.v1, '+token,
    token+', '+PENDANT_PROTOCOL, PENDANT_PROTOCOL+','+token+',x', PENDANT_PROTOCOL+', '+token+'\r\n',
    PENDANT_PROTOCOL+',\u00a0'+token, PENDANT_PROTOCOL+','+token.slice(1)+'B', PENDANT_PROTOCOL+',AAAA']) {
    expect(offeredToken(value)).toBeNull();
  }
});

it('notices are bare ASCII tokens only, separate from automatic ping/pong', () => {
  for (const kind of ['joined','peer-joined','peer-absent','join-refused','peer-signed-out'] as const) {
    expect(notice(kind)).toBe(kind);
    expect(parseNotice(kind)).toBe(kind);
    expect(parseNotice(kind+' ')).toBeNull();
  }
  expect([PING, PONG]).toEqual(['ping','pong']);
  for (const input of [PING,PONG,'{"relay":"joined"}','Joined','joined\n',new Uint8Array(),null]) {
    expect(parseNotice(input)).toBeNull();
  }
});

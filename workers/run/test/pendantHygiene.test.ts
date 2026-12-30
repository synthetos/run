/**
 * The join value is the phone's only credential (Codex review of 1a, item 4; red-team F6). It must never show up
 * anywhere the relay writes or answers: response bodies and headers, notices, close reasons, attachments, storage.
 * The Worker hashes it and forwards only the hash, so the room never sees the raw value; the hash itself stays in the
 * PC's attachment. A refused second PC must leave the first PC's room as it was.
 */
import { describe, expect, it } from 'vitest';
import { route } from '../src/routes.ts';
import { PENDANT_OPEN_LIMIT } from '../src/pendantLimits.ts';
import { STAGING_ORIGIN } from './authHarness.ts';
import { bytes, type FakeSocket, joinPair, roomRequest } from './pendantHarness.ts';
import { setup, T0 } from './pendantRoomSetup.ts';
import { pairingHarness as harness } from './pendantRouteHarness.ts';

async function seen(response: Response): Promise<string> {
  return JSON.stringify({ status: response.status, headers: [...response.headers], body: await response.text() });
}

/** Everything one socket received or holds, except its attachments. */
function socketOutput(ws: FakeSocket): string {
  return JSON.stringify({ sent: ws.sent.filter((m) => typeof m === 'string'), closed: ws.closed });
}

describe('in the room', () => {
  it('a whole room life leaks neither join hash; the PC hash stays in the PC attachment only', async () => {
    const s = await setup();
    const wrong = await joinPair(9);
    const outputs: string[] = [];
    const ask = async (side: string, token: string) => outputs.push(await seen(await s.room.fetch(roomRequest(side, token))));
    await ask('pc', s.hash);
    await ask('phone', wrong.hash);
    await ask('pc', wrong.hash);
    await ask('phone', s.hash);
    await ask('phone', s.hash);
    const pc = s.state.socket('pc') as FakeSocket;
    const phone = s.state.socket('phone') as FakeSocket;
    await s.room.webSocketMessage(phone, bytes(16));
    await s.room.webSocketMessage(pc, 'text');
    s.clock.now = T0 + 1;
    await s.room.alarm();

    const everything = [...outputs, socketOutput(pc), socketOutput(phone), JSON.stringify(s.state.storageLog), JSON.stringify(phone.attachmentLog)].join('\n');
    for (const secret of [s.join, wrong.join, s.hash, wrong.hash]) expect(everything).not.toContain(secret);
    const pcAttachments = JSON.stringify(pc.attachmentLog);
    expect(pcAttachments).not.toContain(s.join);
    expect(pcAttachments).not.toContain(wrong.join);
    expect(pcAttachments).not.toContain(wrong.hash);
  });

  it('a second PC for the same room (410, the id is used) leaves the first room untouched', async () => {
    const s = await setup();
    await s.room.fetch(roomRequest('pc', s.hash));
    const first = s.state.socket('pc') as FakeSocket;
    const attachment = first.deserializeAttachment();
    const alarm = s.state.alarm;
    const other = await joinPair(9);
    s.clock.now = T0 + 1000;
    expect((await s.room.fetch(roomRequest('pc', other.hash))).status).toBe(410);
    expect(first.deserializeAttachment()).toEqual(attachment);
    expect(first.attachmentLog).toHaveLength(1);
    expect(first.closed).toBeNull();
    expect(first.sent).toEqual([]);
    expect(s.state.alarm).toBe(alarm);
    expect(s.state.sockets).toHaveLength(1);
    // The first PC's join value still works; the second PC's does not.
    expect((await s.room.fetch(roomRequest('phone', other.hash))).status).toBe(403);
    expect((await s.room.fetch(roomRequest('phone', s.hash))).status).toBe(200);
  });
});

describe('a refused phone learns nothing about the room (red-team F9)', () => {
  type S = Awaited<ReturnType<typeof setup>>;
  const cases: [string, (s: S) => Promise<string>][] = [
    ['no PC', (s) => Promise.resolve(s.hash)],
    ['a wrong join hash', async () => (await joinPair(9)).hash],
    ['a phone already joined', async (s) => {
      await s.room.fetch(roomRequest('phone', s.hash));
      return s.hash;
    }],
    ['the join window over', (s) => {
      s.clock.now = T0 + 10 * 60_000;
      return Promise.resolve(s.hash);
    }],
    ['the room ended', async (s) => {
      await s.room.webSocketMessage(s.state.socket('pc') as FakeSocket, 'text');
      return s.hash;
    }],
  ];

  it('every phone refusal is the same bare 403; the PC is still told when it is there', async () => {
    const answers = new Set<string>();
    for (const [name, arrange] of cases) {
      const s = await setup();
      if (name !== 'no PC') await s.room.fetch(roomRequest('pc', s.hash));
      const token = await arrange(s);
      const res = await s.room.fetch(roomRequest('phone', token));
      answers.add(await seen(res));
      if (name === 'a wrong join hash' || name === 'a phone already joined' || name === 'the join window over') {
        expect(s.state.socket('pc')?.notices(), name).toContain('join-refused');
      }
    }
    expect([...answers]).toEqual([JSON.stringify({ status: 403, headers: [], body: '' })]);
  });
});

describe('in the route', () => {
  it('forwards only the hash of the join value, in x-pendant-token: the raw value never reaches the room', async () => {
    const h = await harness();
    await route(h.open('phone', h.join), h.env);
    const [sent] = h.forwarded;
    const everything = JSON.stringify({ url: sent?.request.url, headers: [...(sent?.request.headers ?? [])], body: await sent?.request.text() });
    expect(everything).not.toContain(h.join);
    expect(sent?.request.headers.get('x-pendant-token')).toBe(h.hash);
    const carrying = [...(sent?.request.headers ?? [])].filter(([, value]) => value.includes(h.hash)).map(([name]) => name);
    expect(carrying).toEqual(['x-pendant-token']);
  });

  it('no refusal echoes the join value, in its body or its headers', async () => {
    const h = await harness();
    const refusals = [
      h.open('phone', h.join, { origin: 'https://evil.example' }),
      h.open('phone', h.join, { 'sec-websocket-protocol': `run-pendant.v1, ${h.join}` }),
      h.open('phone', h.join, {}, `/api/pendant/x/phone`),
      new Request(`${STAGING_ORIGIN}/api/pendant/AAECAwQFBgcICQoLDA0ODw/phone`, { headers: { 'sec-websocket-protocol': `run-pendant.v1, ${h.join}` } }),
      h.open('pc', h.join),
    ];
    for (const request of refusals) {
      const response = await route(request, h.env);
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(await seen(response)).not.toContain(h.join);
    }
    for (let i = 0; i < PENDANT_OPEN_LIMIT; i += 1) await route(h.open('phone', h.join), h.env);
    const limited = await route(h.open('phone', h.join), h.env);
    expect(limited.status).toBe(429);
    expect(await seen(limited)).not.toContain(h.join);
    // The rate store keeps a keyed hash of the address and the side, never a token.
    expect(JSON.stringify(h.sql.prepare('SELECT * FROM login_rate').all())).not.toContain(h.join);
  });
});

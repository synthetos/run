import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { connect } from '../src/cloud/pendant/socket.ts';
import { credentials } from '../src/cloud/pendant/keys.ts';
import { Handshake } from '../src/cloud/pendant/handshake.ts';
import { Wire, wires, signal } from './pendantWire.ts';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', Wire);
  vi.stubGlobal('location', { origin: 'https://run.example' });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  wires.length = 0;
});

const secret = () => new Uint8Array(32).fill(42);

async function host() {
  const ended = signal();
  const reasons: string[] = [];
  await connect('pc', secret(), {
    state(event, reason?: string) {
      if (reason) reasons.push(reason);
      if (event === 'closed') ended.resolve();
    },
    watch() { throw new Error(); },
  });
  const wire = wires.at(-1);
  if (!wire) throw new Error();
  wire.onopen();
  wire.notice('peer-joined');
  await wire.written.promise;
  const hello = wire.sent[0];
  if (!hello) throw new Error();
  return { wire, hello, reasons, closed: ended.promise };
}

async function withPhone() {
  const pc = await host();
  const phone = new Handshake('phone', (await credentials(secret())).key);
  const { reply } = await phone.receive(pc.hello);
  if (!reply) throw new Error();
  pc.wire.written = signal();
  pc.wire.onmessage({ data: reply.buffer });
  await pc.wire.written.promise;
  const finish = pc.wire.sent[1];
  if (!finish) throw new Error();
  const { channel } = await phone.receive(finish);
  if (!channel) throw new Error();
  return { ...pc, tick: () => channel.seal({ kind: 'tick' }) };
}

it('reports a new handshake version even when its record length changed', async () => {
  const pc = await host();
  pc.wire.onmessage({ data: new Uint8Array([2, 2, 3]).buffer });
  await pc.closed;
  expect(pc.reasons).toEqual(['version-mismatch']);
});

it('retires the socket even if the listener throws on open and close', async () => {
  await connect('pc', secret(), { state() { throw new Error(); }, watch() {} });
  const socket = wires.at(-1);
  if (!socket) throw new Error();
  expect(() => socket.onopen()).not.toThrow();
  expect(socket.closes).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('rejects a reflected PC hello', async () => {
  const pc = await host();
  pc.wire.onmessage({ data: pc.hello.buffer });
  await pc.closed;
  expect(pc.reasons).toEqual(['check-failed']);
});

it('ends the socket before accepting either of two swapped ticks', async () => {
  const pc = await withPhone();
  const first = await pc.tick();
  const second = await pc.tick();
  pc.wire.onmessage({ data: second.buffer });
  pc.wire.onmessage({ data: first.buffer });
  await pc.closed;
  expect(pc.wire.sent).toHaveLength(2);
  expect(pc.reasons).toEqual(['check-failed']);
});

it('caps authenticated tick replies even when a phone floods the relay', async () => {
  const pc = await withPhone();
  for (let i = 0; i < 17; i++) pc.wire.onmessage({ data: (await pc.tick()).buffer });
  await pc.closed;
  expect(pc.reasons).toEqual(['check-failed']);
  expect(pc.wire.sent).toHaveLength(18);
});

it('does not report ready after a failed first heartbeat reply', async () => {
  const pc = await withPhone();
  pc.wire.readyState = 2;
  pc.wire.onmessage({ data: (await pc.tick()).buffer });
  await pc.closed;
  expect(pc.reasons).toEqual(['link-lost']);
});

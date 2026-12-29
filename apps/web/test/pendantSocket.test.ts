import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connect } from '../src/cloud/pendant/socket.ts';
import { credentials } from '../src/cloud/pendant/keys.ts';
import { Handshake } from '../src/cloud/pendant/handshake.ts';
import type { Side, Watch } from '../src/cloud/pendant/messages.ts';

class Wire {
  protocol = 'run-pendant.v1';
  binaryType = 'blob';
  bufferedAmount = 0;
  readyState = 1;
  onopen = () => {};
  onmessage = (_event: { data: unknown }) => {};
  onerror = () => {};
  onclose = (_event: { code: number }) => {};
  sent: Uint8Array<ArrayBuffer>[] = [];
  written = signal();
  peer?: Wire;
  closes = 0;
  url: string;
  protocols: string[];

  constructor(url: string, protocols: string[]) {
    this.url = url;
    this.protocols = protocols;
    wires.push(this);
  }

  send(bytes: Uint8Array<ArrayBuffer>) {
    this.sent.push(bytes);
    this.written.resolve();
    const data = bytes.slice().buffer;
    void Promise.resolve().then(() => this.peer?.onmessage({ data }));
  }

  close() {
    this.closes++;
    this.readyState = 3;
    this.onclose({ code: 1000 });
    this.peer?.onclose({ code: 4002 });
  }

  notice(relay: string) {
    this.onmessage({ data: JSON.stringify({ relay, at: 0, peerSince: 0 }) });
  }
}

const wires: Wire[] = [];
const log = { kind: 'log', line: 'ok' } as const;

function signal() {
  let done = () => {};
  const promise = new Promise<void>((resolve) => { done = resolve; });
  return { promise, resolve: () => done() };
}

async function endpoint(side: Side, seed = 1) {
  const events: string[] = [];
  const reasons: string[] = [];
  const messages: Watch[] = [];
  const ready = signal();
  const closed = signal();
  const received = signal();
  const status = signal();
  const burst = signal();
  const link = await connect(side, new Uint8Array(32).fill(seed), {
    state(state, reason?: string) {
      if (reason) reasons.push(reason);
      events.push(state);
      if (state === 'ready') ready.resolve();
      if (state === 'closed') closed.resolve();
    },
    watch(value) {
      messages.push(value);
      if (messages.length === 8) burst.resolve();
      if (value.kind === 'status') status.resolve();
      received.resolve();
    },
  });
  const wire = wires.at(-1);
  if (!wire) throw new Error();
  return { link, wire, events, messages, reasons, ready: ready.promise, closed: closed.promise,
    received: received.promise, status: status.promise, burst: burst.promise };
}

async function pair(seed = 1, phoneSeed = seed) {
  const pc = await endpoint('pc', seed);
  const phone = await endpoint('phone', phoneSeed);
  pc.wire.peer = phone.wire;
  phone.wire.peer = pc.wire;
  pc.wire.onopen();
  phone.wire.onopen();
  pc.wire.notice('peer-joined');
  phone.wire.notice('joined');
  return { pc, phone };
}

async function linked(seed = 1) {
  const { pc, phone } = await pair(seed);
  await Promise.all([pc.ready, phone.ready]);
  return { pc, phone };
}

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

describe('close reasons', () => {
  it.each([
    [4001, 'room-gone'], [4003, 'room-gone'], [4002, 'peer-closed'], [1006, 'link-lost'],
    [1003, 'check-failed'], [1009, 'check-failed'], [4004, 'check-failed'],
  ] as const)('maps relay code %i once', async (code, reason) => {
    const pc = await endpoint('pc');
    pc.wire.onclose({ code });
    pc.link.close();
    expect(pc.reasons).toEqual([reason]);
  });

  it('treats an absent peer as disconnected', async () => {
    const { pc } = await linked();
    pc.wire.notice('peer-absent');
    await pc.closed;
    expect(pc.reasons).toEqual(['peer-closed']);
  });

  it('distinguishes local retirement from peer loss', async () => {
    const { pc, phone } = await linked();
    pc.link.close();
    expect(pc.reasons).toEqual(['local']);
    expect(phone.reasons).toEqual(['peer-closed']);
  });

  it('distinguishes a binary version mismatch from failed authentication', async () => {
    const { pc, phone } = await linked();
    const record = pc.wire.sent.at(-1);
    if (!record) throw new Error();
    record[0] = 2;
    pc.wire.send(record);
    await phone.closed;
    expect(phone.reasons).toEqual(['version-mismatch']);
  });
});

describe('relay admission', () => {
  it('offers credentials outside the URL and authenticates before watching', async () => {
    const { pc, phone } = await linked();
    expect(pc.wire.url).toMatch(/^wss:\/\/run\.example\/api\/pendant\/[\w-]{22}\/pc$/);
    expect(phone.wire.url).toBe(pc.wire.url.replace(/pc$/, 'phone'));
    expect(pc.wire.protocols).toEqual(['run-pendant.v1', expect.stringMatching(/^[\w-]{43}$/)]);
    expect(phone.wire.protocols[1]).not.toBe(pc.wire.protocols[1]);
    expect(phone.wire.binaryType).toBe('arraybuffer');
    expect(pc.events).toEqual(['open', 'joined', 'ready']);
    expect(phone.link.send(log)).toBe(false);
    pc.wire.notice('join-refused');
    expect(pc.link.send(log)).toBe(true);
    await phone.received;
    expect(phone.messages).toEqual([log]);
    expect(pc.events.at(-1)).toBe('refused');
  });

  it('fails closed on protocol mismatch', async () => {
    const { wire, events } = await endpoint('phone');
    wire.protocol = 'run-pendant.v2';
    wire.onopen();
    expect(events).toEqual(['closed']);
  });

  it('closes both on a wrong key', async () => {
    const { pc, phone } = await pair(1, 2);
    await Promise.all([pc.closed, phone.closed]);
    expect(pc.reasons).toEqual(['check-failed']);
    expect(phone.events).not.toContain('ready');
  });

  it('rejects bad relay notices and premature records', async () => {
    for (const data of ['bad', '{}', 'x'.repeat(257), '{"relay":"joined"}', new ArrayBuffer(1), 3]) {
      const { wire, closed } = await endpoint('pc');
      wire.onopen();
      wire.onmessage({ data });
      await closed;
      expect(wire.closes).toBe(1);
    }
  });

  it('bounds admission and handshake waits', async () => {
    const pc = await endpoint('pc');
    expect(pc.link.send(log)).toBe(false);
    vi.advanceTimersByTime(120000);
    expect(pc.events).toEqual(['closed']);
    const phone = await endpoint('phone');
    phone.wire.onopen();
    phone.wire.notice('joined');
    await vi.advanceTimersByTimeAsync(10000);
    expect(phone.events.at(-1)).toBe('closed');
  });
});

describe('late events and backpressure', () => {
  it('bounds log bursts, keeps their order and appends the latest status', async () => {
    const { pc, phone } = await linked();
    const state = { kind: 'status', state: 'idle', position: null, progress: null } as const;
    const accepted: Watch[] = [];
    for (let i = 0; i < 150; i++) {
      const entry = { ...log, line: String(i) };
      if (pc.link.send(entry)) accepted.push(entry);
      expect(pc.link.send({ ...state, progress: i % 100 })).toBe(true);
    }
    expect(accepted).toHaveLength(12);
    await phone.burst;
    vi.advanceTimersByTime(300);
    await phone.status;
    expect(phone.messages).toEqual([...accepted, { ...state, progress: 49 }]);
    expect(pc.reasons).toEqual([]);
  });

  it('refuses invalid sends synchronously without consuming a counter or losing the link', async () => {
    const { pc, phone } = await linked();
    const invalid = { kind: 'status', state: 'idle', position: [NaN, 2, 3], progress: null } as const;
    expect(pc.link.send(invalid)).toBe(false);
    expect(pc.link.send({ kind: 'log', line: '😀'.repeat(506) })).toBe(false);
    expect(pc.link.send({ kind: 'tick' } as unknown as Watch)).toBe(false);
    const xyz: [number, number, number] = [1, 2, 3];
    expect(pc.link.send({ ...invalid, position: xyz })).toBe(true);
    xyz[0] = NaN;
    await phone.received;
    expect(phone.messages).toEqual([{ ...invalid, position: [1, 2, 3] }]);
    expect(pc.reasons).toEqual([]);
  });

});

describe('late transport events', () => {
  it('ignores late opens and notices in local development', async () => {
    vi.stubGlobal('location', { origin: 'http://localhost' });
    const { wire, link, events } = await endpoint('pc');
    expect(wire.url.startsWith('ws:')).toBe(true);
    link.close();
    wire.onopen();
    wire.notice('peer-joined');
    expect(events).toEqual(['closed']);
  });

  it('bounds pending work', async () => {
    const pc = await endpoint('pc');
    pc.wire.onopen();
    for (let i = 0; i < 101; i++) pc.wire.notice('join-refused');
    expect(pc.events).toEqual(['open', 'closed']);
  });

  it('closes when the transport falls behind', async () => {
    const { pc } = await linked();
    pc.wire.bufferedAmount = 65537;
    pc.link.send(log);
    await pc.closed;
    expect(pc.wire.sent).toHaveLength(3);
  });

  it('discards crypto completions after close', async () => {
    const { pc, phone } = await linked();
    pc.link.send(log);
    await Promise.resolve();
    pc.link.close();
    await linked(2);
    expect(pc.wire.sent).toHaveLength(3);
    expect(phone.messages).toEqual([]);
  });

  it('discards an in-progress decrypt after close', async () => {
    const { pc, phone } = await linked();
    pc.wire.written = signal();
    pc.link.send(log);
    await pc.wire.written.promise;
    await Promise.resolve();
    await Promise.resolve();
    phone.link.close();
    await linked(2);
    expect(phone.messages).toEqual([]);
  });

  it.each([true, false])('requires a tick before watch data, interrupted=%s', async (interrupt) => {
    const { key } = await credentials(new Uint8Array(32).fill(1));
    const pc = new Handshake('pc', key);
    const phone = await endpoint('phone');
    phone.wire.onopen();
    phone.wire.notice('joined');
    phone.wire.onmessage({ data: (await pc.start()).buffer });
    if (interrupt) {
      await Promise.resolve();
      phone.link.close();
      await linked(2);
      expect(phone.wire.sent).toEqual([]);
      return;
    }
    await phone.wire.written.promise;
    const answer = phone.wire.sent[0];
    if (!answer) throw new Error();
    const finish = await pc.receive(answer);
    if (!finish.reply || !finish.channel) throw new Error();
    phone.wire.onmessage({ data: finish.reply.buffer });
    phone.wire.onmessage({ data: (await finish.channel.seal(log)).buffer });
    await phone.closed;
    expect(phone.messages).toEqual([]);
    expect(phone.events).not.toContain('ready');
  });
});

describe('sealed link lifetime', () => {
  it('ends the entire link on replay', async () => {
    const { pc, phone } = await linked();
    const frame = phone.wire.sent.at(-1);
    if (!frame) throw new Error();
    phone.wire.send(frame);
    await Promise.all([pc.closed, phone.closed]);
    expect(pc.messages).toEqual([]);
  });

  it('expires exactly 1500 ms after an off-cycle tick', async () => {
    const { pc, phone } = await linked();
    vi.advanceTimersByTime(500);
    vi.advanceTimersByTime(120);
    pc.link.send(log);
    await phone.received;
    // The phone has processed the PC tick ahead of the log. The reverse
    // tick may still be decrypting, so isolate the phone from a PC close.
    delete pc.wire.peer;
    delete phone.wire.peer;
    vi.advanceTimersByTime(1499);
    expect(phone.events.at(-1)).toBe('ready');
    vi.advanceTimersByTime(1);
    expect(phone.events.at(-1)).toBe('closed');
    expect(phone.reasons).toEqual(['link-lost']);
  });

  it('sends ticks and ignores relay hints for liveness', async () => {
    const { pc, phone } = await linked();
    const before = pc.wire.sent.length;
    vi.advanceTimersByTime(500);
    pc.link.send(log);
    await phone.received;
    expect(pc.wire.sent.length).toBe(before + 2);
    pc.wire.notice('join-refused');
    vi.advanceTimersByTime(1500);
    expect(pc.events.at(-1)).toBe('closed');
  });

  it('drops in-flight records and reconnects only with a fresh pairing', async () => {
    const { pc, phone } = await linked();
    pc.link.send(log);
    pc.wire.onerror();
    const fresh = await linked(2);
    expect(fresh.pc.wire.url).not.toBe(pc.wire.url);
    expect(pc.link.send(log)).toBe(false);
    expect(phone.messages).toEqual([]);
    expect(fresh.phone.messages).toEqual([]);
    fresh.pc.link.send(log);
    await fresh.phone.received;
    expect(fresh.phone.messages).toEqual([log]);
  });

  it('closes once when both ends leave together', async () => {
    const { pc, phone } = await linked();
    pc.link.close();
    phone.link.close();
    for (const end of [pc, phone]) {
      expect(end.events).toEqual(['open', 'joined', 'ready', 'closed']);
      expect(end.wire.closes).toBe(1);
    }
    expect(vi.getTimerCount()).toBe(0);
  });
});

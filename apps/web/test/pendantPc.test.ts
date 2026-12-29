import { signal as liveSignal } from '@preact/signals';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startPairing, type PairState } from '../src/pendant/pcPairing.ts';
import { pendantLink } from '../src/qr/link.ts';
import { connect } from '../src/cloud/pendant/socket.ts';
import * as sockets from '../src/cloud/pendant/socket.ts';
import { Wire, wires, signal } from './pendantWire.ts';
import type { Watch } from '../src/cloud/pendant/messages.ts';

const host = 'staging.run.synthetos.com';
const origin = 'https://' + host;
const key = () => new Uint8Array(32).fill(42);
const grant = { subject: 'tester', canConnect: true };
const reply = (subject = 'tester') => Response.json({ account: { ...grant, subject }, signIn: true, pendant: true });
const request = vi.fn(async () => reply());
const state = () => ({ kind: 'status', state: 'idle', position: null, progress: null } as const);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', Wire);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('location', { origin, hostname: host });
  vi.stubGlobal('fetch', request);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  wires.length = 0;
});

type Options = Parameters<typeof startPairing>[0];
function begin(read: Options['read'] = state, subscribe: Options['subscribe'] = () => () => {}) {
  const states: PairState[] = [];
  const opened = signal();
  const socket = signal();
  class PcWire extends Wire {
    constructor(url: string, protocols: string[]) {
      super(url, protocols);
      socket.resolve();
    }
  }
  vi.stubGlobal('WebSocket', PcWire);
  const cancel = startPairing({
    subject: grant.subject, read, subscribe,
    change(value) {
      states.push(value);
      if (value.phase === 'connected') opened.resolve();
    },
  });
  return { cancel, states, opened: opened.promise, socket: socket.promise };
}

async function openPc(read?: Options['read'], subscribe?: Options['subscribe']) {
  const pc = begin(read, subscribe);
  await pc.socket;
  const wire = wires[0];
  if (!wire) throw new Error();
  wire.onopen();
  return { ...pc, wire };
}

it('puts K only in the fragment and never logs or stores it, including cancellation', async () => {
  const link = new URL(pendantLink(origin, key()));
  expect(link.origin + link.pathname).toBe(origin + '/p/');
  expect(link.search).toBe('');
  expect(link.hash).toBe('#' + btoa('*'.repeat(32)).slice(0, -1));
  const log = vi.spyOn(console, 'log');
  const write = vi.fn();
  vi.stubGlobal('sessionStorage', { setItem: write });
  vi.stubGlobal('localStorage', { setItem: write });
  const pc = await openPc();
  expect(pc.states.at(-1)?.phase).toBe('qr');
  expect(pc.wire.url).toMatch(/\/api\/pendant\/[\w-]{22}\/pc$/);
  pc.cancel();
  expect(pc.wire.closes).toBe(1);
  expect(write).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps the QR private until the relay accepts the PC', async () => {
  const pc = begin();
  await pc.socket;
  vi.advanceTimersByTime(2000);
  expect(pc.states).toEqual([{ phase: 'opening' }]);
  pc.cancel();
});

it('expires on a late relay open even if the countdown timer was suspended', async () => {
  const pc = begin();
  await pc.socket;
  await vi.advanceTimersByTimeAsync(1);
  vi.spyOn(performance, 'now').mockReturnValue(130000);
  wires[0]?.onopen();
  expect(pc.states.at(-1)).toEqual({ phase: 'disconnected' });
  expect(wires[0]?.closes).toBe(1);
});

it('fails closed on subject change before pairing', async () => {
  request.mockImplementationOnce(async () => reply('other'));
  const pc = begin();
  await vi.advanceTimersByTimeAsync(1);
  expect(pc.states.at(-1)?.phase).toBe('disconnected');
  expect(wires).toHaveLength(0);
});

it('cancels a pending session check and expires an unused QR', async () => {
  begin().cancel();
  const pc = await openPc();
  expect(wires).toHaveLength(1);
  vi.advanceTimersByTime(120000);
  expect(pc.states.at(-1)).toEqual({ phase: 'disconnected' });
  expect(pc.wire.closes).toBe(1);
});

it('handles a refused second scan, visibility, focus and relay loss without opening another socket', async () => {
  const pc = await openPc();
  pc.wire.notice('join-refused');
  await vi.advanceTimersByTimeAsync(1);
  expect(pc.states.at(-1)).toMatchObject({ phase: 'qr', refused: true });
  Object.assign(document, { visibilityState: 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  expect(request).toHaveBeenCalledTimes(1);
  Object.assign(document, { visibilityState: 'visible' });
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('focus'));
  await vi.advanceTimersByTimeAsync(1);
  expect(request).toHaveBeenCalledTimes(3);
  expect(wires).toHaveLength(1);
  pc.wire.onerror();
  pc.cancel();
  expect(pc.states.at(-1)).toEqual({ phase: 'disconnected' });
  expect(pc.wire.closes).toBe(1);
});

it('discards a socket that arrives after cancellation', async () => {
  const pc = begin();
  await pc.socket;
  pc.cancel();
  await vi.advanceTimersByTimeAsync(1);
  expect(wires[0]?.closes).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('reports only the approved state on QR overflow and clears the input', async () => {
  const bytes = key();
  vi.spyOn(crypto, 'getRandomValues').mockReturnValueOnce(bytes);
  vi.stubGlobal('location', { hostname: host, origin: origin + 'x'.repeat(200) });
  const error = vi.spyOn(console, 'error');
  const pc = begin();
  await vi.advanceTimersByTimeAsync(1);
  expect(pc.states).toEqual([{ phase: 'opening' }, { phase: 'disconnected' }]);
  expect(error).not.toHaveBeenCalled();
  expect(bytes).toEqual(new Uint8Array(32));
});

it('retires the QR for the entire interval between admission and authentication', async () => {
  const pc = await openPc();
  pc.wire.notice('peer-joined');
  await pc.wire.written.promise;
  vi.advanceTimersByTime(2000);
  expect(pc.states.map(s => s.phase)).toEqual(['opening', 'qr', 'pairing']);
  pc.cancel();
});

it('keeps a link across a single failed read, closing after two consecutive failures', async () => {
  const pc = await openPc();
  const unavailable = async () => new Response(null, { status: 503 });
  request.mockImplementationOnce(unavailable);
  await vi.advanceTimersByTimeAsync(30000);
  expect(pc.wire.closes).toBe(0);
  expect(request).toHaveBeenCalledTimes(3);
  request.mockImplementationOnce(unavailable).mockImplementationOnce(unavailable);
  await vi.advanceTimersByTimeAsync(30000);
  expect(request).toHaveBeenCalledTimes(5);
  expect(pc.wire.closes).toBe(1);
});

it('isolates a failed pendant projection from the live signal and closes only the pairing', async () => {
  const live = liveSignal(0);
  const original = sockets.connect;
  const listeners: sockets.Listener[] = [];
  vi.spyOn(sockets, 'connect').mockImplementation((side, secret, listener) => {
    listeners.push(listener);
    return original(side, secret, listener);
  });
  const read = vi.fn(() => {
    if (live.peek()) throw new Error('projection');
    return state();
  });
  const pc = await openPc(read, sample => live.subscribe(sample));
  listeners[0]?.state('ready');
  const observer = vi.fn();
  const unsubscribe = live.subscribe(observer);
  vi.advanceTimersByTime(150);
  expect(() => { live.value = 1; }).not.toThrow();
  expect(observer).toHaveBeenCalledWith(1);
  expect(pc.states.at(-1)).toEqual({ phase: 'disconnected' });
  expect(pc.wire.closes).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
  read.mockClear();
  live.value = 2;
  expect(observer).toHaveBeenCalledWith(2);
  expect(read).not.toHaveBeenCalled();
  unsubscribe();
});

it('ends the PC session if the transport hands it an inbound watch record', async () => {
  const original = sockets.connect;
  const listeners: sockets.Listener[] = [];
  vi.spyOn(sockets, 'connect').mockImplementation((side, secret, listener) => {
    listeners.push(listener);
    return original(side, secret, listener);
  });
  const pc = await openPc();
  listeners[0]?.watch(state());
  expect(pc.states.at(-1)).toEqual({ phase: 'disconnected' });
  expect(pc.wire.closes).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('discards a late retry when the viewer has cancelled', async () => {
  const pc = await openPc();
  request.mockImplementationOnce(async () => new Response(null, { status: 503 }))
    .mockImplementationOnce(async () => { pc.cancel(); return reply(); });
  window.dispatchEvent(new Event('focus'));
  await vi.advanceTimersByTimeAsync(1);
  expect(request).toHaveBeenCalledTimes(3);
  expect(pc.wire.closes).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('revalidates the session and closes on loss of permission', async () => {
  const pc = await openPc();
  request.mockImplementationOnce(async () => Response.json({ account: null }));
  await vi.advanceTimersByTimeAsync(30000);
  expect(pc.wire.closes).toBe(1);
  expect(pc.states.at(-1)?.phase).toBe('disconnected');
  expect(request).toHaveBeenCalledTimes(2);
});

it('authenticates before publishing, removes QR and cleans up', async () => {
  const random = vi.spyOn(crypto, 'getRandomValues').mockReturnValueOnce(key());
  const read = vi.fn(state);
  const pc = await openPc(read);
  random.mockRestore();
  const data: Watch[] = [];
  const received = signal();
  await connect('phone', key(), { state() {}, watch(message) { data.push(message); received.resolve(); } });
  const peer = wires[1];
  if (!peer) throw new Error();
  peer.peer = pc.wire;
  pc.wire.peer = peer;
  peer.onopen();
  pc.wire.notice('peer-joined');
  peer.notice('joined');
  await pc.opened;
  await received.promise;
  expect(pc.states.at(-1)).toEqual({ phase: 'connected', refused: false });
  expect(data).toEqual([state()]);
  // Ignore timer-driven reads and isolate the asynchronous authenticated reply.
  const pending = signal();
  const original = pc.wire.send.bind(pc.wire);
  pc.wire.send = bytes => { original(bytes); pending.resolve(); };
  vi.advanceTimersByTime(500);
  read.mockClear();
  await pending.promise;
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event('pagehide'));
  expect(vi.getTimerCount()).toBe(0);
});

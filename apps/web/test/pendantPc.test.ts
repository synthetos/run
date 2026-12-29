import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startPairing, type PairState } from '../src/pendant/pcPairing.ts';
import { pendantLink } from '../src/qr/link.ts';
import { connect } from '../src/cloud/pendant/socket.ts';
import { Wire, wires, signal } from './pendantWire.ts';
import type { Watch } from '../src/cloud/pendant/messages.ts';

const host = 'staging.run.synthetos.com';
const origin = 'https://' + host;
const key = () => new Uint8Array(32).fill(42);
const grant = { subject: 'tester', canConnect: true };
const reply = (subject = 'tester') => Response.json({ account: { ...grant, subject }, signIn: true, pendant: true });
const request = vi.fn(async () => reply());
const release = vi.fn(async () => {});
const wake = vi.fn(async () => ({ release }));
const state = () => ({ kind: 'status', state: 'idle', position: null, progress: null } as const);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', Wire);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('navigator', { wakeLock: { request: wake } });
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

function begin() {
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
    subject: grant.subject, read: state,
    change(value) {
      states.push(value);
      if (value.phase === 'connected') opened.resolve();
    },
  });
  return { cancel, states, opened: opened.promise, socket: socket.promise };
}

async function openPc() {
  const pc = begin();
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

it('revalidates the session and closes on loss of permission', async () => {
  const pc = await openPc();
  request.mockImplementationOnce(async () => Response.json({ account: null }));
  await vi.advanceTimersByTimeAsync(30000);
  expect(pc.wire.closes).toBe(1);
  expect(pc.states.at(-1)?.phase).toBe('disconnected');
});

it('authenticates before publishing, removes QR, holds the screen and cleans up', async () => {
  const random = vi.spyOn(crypto, 'getRandomValues').mockReturnValueOnce(key());
  const pc = await openPc();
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
  expect(wake).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event('pagehide'));
  expect(release).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

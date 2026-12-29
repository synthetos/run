import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSnapshot } from '@synthetos/machine';
import { machineLockName, parseStopAck, parseStopRequest, STOP_ACK_TIMEOUT_MS } from '../src/machine-worker/stopChannel.ts';
import { MachineStopService, type StopSession } from '../src/machine-worker/stopService.ts';
import { forgetDeviceSafety, memoryDeviceSafety } from '../src/live/deviceSafety.ts';
import { installEscapeStop, LockWatcher, NO_ROLE, TabStop, type Timers } from '../src/live/tabStop.ts';
import { FakeChannel } from './tabStopChannel.ts';
import { FakeLocks } from './tabStopLocks.ts';

/**
 * ROADMAP P1-06: Pause, Escape, the machine Web Lock and cross-tab stop
 * requests (SAFETY §4.3, §4.4; T-S18, T-S29, T-S73 at unit level).
 *
 * A fake BroadcastChannel bus (delivery to every other channel of the same
 * name, asynchronously, as browsers do) and a fake LockManager stand in for
 * the browser; the worker side (`MachineStopService`) and the window side
 * (`TabStop`, `LockWatcher`, `StopControls`) are the shipped classes.
 */

// ---------------------------------------------------------------- fakes

class Bus {
  readonly channels: FakeChannel[] = [];
  channel(): FakeChannel {
    const c = new FakeChannel(this);
    this.channels.push(c);
    return c;
  }
}


function fakeSession(id: string | undefined): StopSession & { calls: string[]; open(): void; close(): void; setId(id: string): void } {
  const listeners: (() => void)[] = [];
  let snapshot = { overlays: [], port: null, identity: null, live: { pos: {}, mpo: {} } } as unknown as SessionSnapshot;
  const set = (patch: Partial<Record<string, unknown>>): void => {
    snapshot = { ...snapshot, ...patch } as SessionSnapshot;
    for (const l of listeners) l();
  };
  const calls: string[] = [];
  return {
    calls,
    get snapshot() {
      return snapshot;
    },
    subscribe: (l: () => void) => listeners.push(l),
    stopWritten: async intent => (calls.push(intent), true),
    open: () => set({ port: { kind: 'sim', usbVendorId: 1, usbProductId: 2 }, identity: id === undefined ? null : { id } }),
    close: () => set({ port: null, identity: null }),
    setId: (next: string) => set({ identity: { id: next } }),
  };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

const realTimers: Timers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

let ids = 0;
const newId = (): string => `req-${++ids}`;

// ---------------------------------------------------------------- protocol

describe('stop channel protocol', () => {
  it('accepts exactly a stop-class request and nothing else', () => {
    expect(parseStopRequest({ v: 1, kind: 'stop-request', id: 'a', action: 'pause' })).toEqual({ v: 1, kind: 'stop-request', id: 'a', action: 'pause' });
    for (const bad of [
      { v: 1, kind: 'stop-request', id: 'a', action: 'start' },
      { v: 1, kind: 'stop-request', id: 'a', action: 'gcode', line: 'G0 X10' },
      { v: 1, kind: 'stop-request', id: 'a', action: 'pause', extra: 1 },
      { v: 2, kind: 'stop-request', id: 'a', action: 'pause' },
      { v: 1, kind: 'open', id: 'a', action: 'pause' },
      { v: 1, kind: 'stop-request', id: '', action: 'pause' },
      { v: 1, kind: 'stop-request', id: 'x'.repeat(65), action: 'pause' },
      { v: 3, kind: 'intent', intent: 'feedhold' },
      'pause',
      ['pause'],
      null,
    ]) {
      expect(parseStopRequest(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(parseStopAck({ v: 1, kind: 'stop-ack', id: 'a', machine: 'synthetos-machine:X', accepted: true })).not.toBeNull();
    expect(parseStopAck({ v: 1, kind: 'stop-ack', id: 'a', machine: 'other:X', accepted: true })).toBeNull();
  });

  it('names the lock by the board id, reduced to safe characters, or per worker when there is none', () => {
    expect(machineLockName('SIM-EN-0001', 'w1')).toBe('synthetos-machine:SIM-EN-0001');
    expect(machineLockName('<b>x y</b>', 'w1')).toBe('synthetos-machine:bxyb');
    expect(machineLockName(undefined, 'abc')).toBe('synthetos-machine:unidentified-abc');
    expect(machineLockName('‮', 'abc')).toBe('synthetos-machine:unidentified-abc');
  });
});

// ---------------------------------------------------------------- worker

describe('MachineStopService (machine.worker)', () => {
  it('holds synthetos-machine:<board id> while a port is open and releases it on close', async () => {
    const { session, locks, service } = setup(null);
    expect(service.lock).toEqual({ kind: 'none' });
    session.open();
    await flush();
    expect([...locks.held.keys()]).toEqual(['synthetos-machine:unidentified-w1']);
    session.setId('SIM-EN-0001');
    await flush();
    expect([...locks.held.keys()]).toEqual(['synthetos-machine:SIM-EN-0001']);
    expect(service.lock).toEqual({ kind: 'held', name: 'synthetos-machine:SIM-EN-0001' });
    session.close();
    await flush();
    expect([...locks.held.keys()]).toEqual([]);
  });

  it('does not take a lock another tab holds for the same board (contended) or answer for its holder', async () => {
    const locks = new FakeLocks();
    locks.held.set('synthetos-machine:SIM-EN-0001', () => undefined);
    const { session, service, bus, channel } = setup('SIM-EN-0001', locks);
    session.open();
    await flush();
    expect(service.lock).toEqual({ kind: 'contended', name: 'synthetos-machine:SIM-EN-0001' });
    const tab = bus.channel();
    tab.postMessage({ v: 1, kind: 'stop-request', id: 'r', action: 'pause' });
    await flush();
    expect(session.calls).toEqual(['feedhold']);
    expect(channel.posted).toMatchObject([{ machine: machineLockName(undefined, 'w1'), accepted: true }]);
  });

  it('without Web Locks the worker still writes stops and reports its own port', async () => {
    const bus = new Bus(), session = fakeSession('X'), channel = bus.channel();
    const service = new MachineStopService({ session, channel, locks: null, instance: 'alone' });
    session.open();
    expect(service.lock.kind).toBe('unavailable');
    bus.channel().postMessage({ v: 1, kind: 'stop-request', id: 'r', action: 'stopJob' });
    await flush();
    expect(session.calls).toEqual(['stopJob']);
    expect(channel.posted).toMatchObject([{ accepted: true }]);
  });

  it('does not claim Stop delivery when the transport fails', async () => {
    const { session, channel, bus } = setup();
    session.open();
    Object.assign(session, { stopWritten: async () => false });
    bus.channel().postMessage({ v: 1, kind: 'stop-request', id: 'r', action: 'stopJob' });
    await flush();
    expect(channel.posted).toMatchObject([{ accepted: false }]);
  });

  it('acts on each stop-class request and acknowledges the Stop write asynchronously (T-S29: no window thread involved)', async () => {
    const { session, channel, bus } = setup();
    session.open();
    await flush();
    const tab = bus.channel();
    tab.postMessage({ v: 1, kind: 'stop-request', id: 'r1', action: 'pause' });
    tab.postMessage({ v: 1, kind: 'stop-request', id: 'r2', action: 'stopJob' });
    tab.postMessage({ v: 1, kind: 'stop-request', id: 'r3', action: 'spindleOff' });
    await flush();
    expect(session.calls).toEqual(['feedhold', 'stopJob', 'spindleOffNow']);
    expect(channel.posted).toEqual(
      ['r1', 'r2', 'r3'].map((id) => ({ v: 1, kind: 'stop-ack', id, machine: 'synthetos-machine:SIM-EN-0001', accepted: true })),
    );
  });

  it('ignores every non-stop message on the channel: no session call, no answer (T-S73)', async () => {
    const { session, channel, bus } = setup();
    session.open();
    await flush();
    const tab = bus.channel();
    for (const m of [{ v: 3, kind: 'open', port: {} }, { v: 1, kind: 'stop-request', id: 'x', action: 'resume' }, { v: 3, kind: 'read', tokens: ['md'] }, 'reset', { kind: 'stop-ack' }]) tab.postMessage(m);
    await flush();
    expect(session.calls).toEqual([]);
    expect(channel.posted).toEqual([]);
  });

  it('answers nothing without an open port: it has no machine', async () => {
    const { session, channel, bus } = setup();
    bus.channel().postMessage({ v: 1, kind: 'stop-request', id: 'r', action: 'pause' });
    await flush();
    expect(session.calls).toEqual([]);
    expect(channel.posted).toEqual([]);
  });
});

// ---------------------------------------------------------------- window

describe('TabStop (requesting tab)', () => {
  it('posts the request synchronously, before anything is awaited (T-S19)', () => {
    const bus = new Bus();
    const channel = bus.channel();
    const stop = new TabStop({ channel, locks: new FakeLocks(), timers: realTimers, newId });
    void stop.request('pause');
    expect(channel.posted).toHaveLength(1);
    expect(channel.posted[0]).toMatchObject({ v: 1, kind: 'stop-request', action: 'pause' });
  });

  it('with two machines LIVE a stop reaches both, and the result lists each machine (T-S73)', async () => {
    const bus = new Bus();
    const locks = new FakeLocks();
    const a = fakeSession('BOARD-A');
    const b = fakeSession('BOARD-B');
    new MachineStopService({ session: a, channel: bus.channel(), locks, instance: 'a' });
    new MachineStopService({ session: b, channel: bus.channel(), locks, instance: 'b' });
    a.open();
    b.open();
    await flush();
    const stop = new TabStop({ channel: bus.channel(), locks, timers: realTimers, newId });
    const result = stop.request('pause');
    await vi.advanceTimersByTimeAsync(STOP_ACK_TIMEOUT_MS);
    expect(a.calls).toEqual(['feedhold']);
    expect(b.calls).toEqual(['feedhold']);
    expect(await result).toEqual({
      kind: 'delivered',
      action: 'pause',
      machines: [
        { machine: 'synthetos-machine:BOARD-A', delivered: true, accepted: true },
        { machine: 'synthetos-machine:BOARD-B', delivered: true, accepted: true },
      ],
    });
  });

  it('a negative Stop receipt is not delivery', async () => {
    const bus = new Bus();
    const locks = new FakeLocks();
    const session = fakeSession('BOARD-A');
    session.stopWritten = async () => false;
    new MachineStopService({ session, channel: bus.channel(), locks, instance: 'a' });
    session.open();
    await flush();
    const result = new TabStop({ channel: bus.channel(), locks, timers: realTimers, newId }).request('stopJob');
    await vi.advanceTimersByTimeAsync(STOP_ACK_TIMEOUT_MS);
    expect(await result).toMatchObject({ kind: 'not-delivered', machines: [{ delivered: false }] });
  });

  it('a held lock whose worker does not answer within 250 ms is STOP NOT DELIVERED (T-S73, HIL-1.11)', async () => {
    const bus = new Bus();
    const locks = new FakeLocks();
    const a = fakeSession('BOARD-A');
    const blocked = bus.channel();
    new MachineStopService({ session: a, channel: blocked, locks, instance: 'a' });
    a.open();
    await flush();
    blocked.closed = true; // The worker is blocked: nothing reaches it.
    const stop = new TabStop({ channel: bus.channel(), locks, timers: realTimers, newId });
    const result = stop.request('stopJob');
    await vi.advanceTimersByTimeAsync(STOP_ACK_TIMEOUT_MS - 1);
    let settled = false;
    void result.then(() => (settled = true));
    await flush();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toEqual({ kind: 'not-delivered', action: 'stopJob', machines: [{ machine: 'synthetos-machine:BOARD-A', delivered: false, accepted: false }] });
  });

  it('no lock held and no answer: nothing to stop; unreadable locks and no answer: not delivered', async () => {
    const bus = new Bus();
    const locks = new FakeLocks();
    const stop = new TabStop({ channel: bus.channel(), locks, timers: realTimers, newId });
    const none = stop.request('pause');
    await vi.advanceTimersByTimeAsync(STOP_ACK_TIMEOUT_MS);
    expect((await none).kind).toBe('no-machine');
    locks.failQuery = true;
    const unknown = stop.request('pause');
    await vi.advanceTimersByTimeAsync(STOP_ACK_TIMEOUT_MS);
    expect((await unknown).kind).toBe('not-delivered');
    const noChannel = new TabStop({ channel: null, locks: new FakeLocks(), timers: realTimers, newId }).request('pause');
    await vi.advanceTimersByTimeAsync(STOP_ACK_TIMEOUT_MS);
    expect((await noChannel).kind).toBe('no-machine');
  });
});

describe('LockWatcher (observer tab)', () => {
  it('another tab holding a machine lock makes this tab an observer; its release is W29 until dismissed', async () => {
    const locks = new FakeLocks();
    let live = false;
    const roles: unknown[] = [];
    const watcher = new LockWatcher({ locks, owner: null, isLive: () => live, timers: realTimers, onChange: (r) => roles.push(r) });
    await watcher.poll();
    expect(watcher.role).toEqual(NO_ROLE);
    locks.held.set('synthetos-machine:BOARD-A', () => undefined);
    await watcher.poll();
    expect(watcher.role).toEqual({ held: ['synthetos-machine:BOARD-A'], own: [], released: [], observing: true });
    locks.drop('synthetos-machine:BOARD-A');
    await watcher.poll();
    expect(watcher.role).toEqual({ held: [], own: [], released: ['synthetos-machine:BOARD-A'], observing: false });
    await watcher.poll();
    expect(watcher.role.released).toEqual(['synthetos-machine:BOARD-A']);
    watcher.dismissReleased();
    expect(watcher.role).toEqual(NO_ROLE);
    // A LIVE tab observes nothing, even with its own worker's lock held.
    live = true;
    locks.held.set('synthetos-machine:MINE', () => undefined);
    await watcher.poll();
    expect(watcher.role.observing).toBe(false);
    expect(roles.length).toBeGreaterThanOrEqual(4);
  });

  it('keeps what it shows when the locks cannot be read', async () => {
    const locks = new FakeLocks();
    locks.held.set('synthetos-machine:BOARD-A', () => undefined);
    const watcher = new LockWatcher({ locks, owner: null, isLive: () => false, timers: realTimers, onChange: () => undefined });
    await watcher.poll();
    locks.failQuery = true;
    locks.drop('synthetos-machine:BOARD-A');
    await watcher.poll();
    expect(watcher.role.observing).toBe(true);
  });

  it('polls every 250 ms once started', async () => {
    const locks = new FakeLocks();
    const watcher = new LockWatcher({ locks, owner: null, isLive: () => false, timers: realTimers, onChange: () => undefined });
    watcher.start();
    await vi.advanceTimersByTimeAsync(1);
    locks.held.set('synthetos-machine:X', () => undefined);
    await vi.advanceTimersByTimeAsync(260);
    expect(watcher.role.observing).toBe(true);
    watcher.stop();
  });
});

describe('Escape (T-S18)', () => {
  it('is listened for in the capture phase; Escape pauses, Space and other keys never do', () => {
    let listener: ((e: KeyboardEvent) => void) | null = null;
    let options: unknown = null;
    const onPause = vi.fn();
    installEscapeStop(
      {
        addEventListener: (_t, l, o) => {
          listener = l;
          options = o;
        },
      },
      onPause,
    );
    expect(options).toEqual({ capture: true });
    const fire = (key: string): void => (listener as unknown as (e: { key: string }) => void)({ key });
    fire(' ');
    fire('Spacebar');
    fire('Enter');
    fire('p');
    expect(onPause).not.toHaveBeenCalled();
    fire('Escape');
    expect(onPause).toHaveBeenCalledTimes(1);
  });
});

describe('destructive device-safety operations (SAFETY §4.1, T-S73)', () => {
  it('are refused while any machine lock is held, or when the locks cannot be read', async () => {
    const store = memoryDeviceSafety({ 'machine:A:c1': 1, 'machine:A:x': 2, 'advisory': 3 });
    const locks = new FakeLocks();
    locks.held.set('synthetos-machine:OTHER', () => undefined);
    expect(await forgetDeviceSafety(store, locks, 'machine:A:')).toEqual({ ok: false, reason: 'machine-locked' });
    expect(store.data.size).toBe(3);
    locks.failQuery = true;
    expect(await forgetDeviceSafety(store, locks, 'machine:A:')).toEqual({ ok: false, reason: 'locks-unknown' });
    expect(await forgetDeviceSafety(store, null, 'machine:A:')).toEqual({ ok: false, reason: 'locks-unknown' });
    locks.failQuery = false;
    locks.drop('synthetos-machine:OTHER');
    expect(await forgetDeviceSafety(store, locks, 'machine:A:')).toEqual({ ok: true, removed: 2 });
    expect([...store.data.keys()]).toEqual(['advisory']);
    await expect(forgetDeviceSafety(store, locks, '')).rejects.toThrow(/prefix/);
  });
});

it('accepts exactly 64 characters in a stop request id without truncating the acknowledgement', () => {
  const id = 'z'.repeat(64);
  expect(parseStopRequest({ v: 1, kind: 'stop-request', id, action: 'pause' })?.id).toBe(id);
  expect(parseStopAck({ v: 1, kind: 'stop-ack', id, machine: 'synthetos-machine:X', accepted: false })?.id).toBe(id);
});

function setup(id: string | null = 'SIM-EN-0001', locks = new FakeLocks(), bus = new Bus()) {
  const session = fakeSession(id ?? undefined);
  const channel = bus.channel();
  const service = new MachineStopService({ session, channel, locks, instance: 'w1' });
  return { session, channel, service, locks, bus };
}

it('bounds Stop write acknowledgement at 200 ms and ignores a late success', async () => {
  const { session, channel, bus } = setup();
  session.open();
  let finish!: (result: boolean) => void;
  const pending = new Promise<boolean>(resolve => { finish = resolve; });
  session.stopWritten = () => pending;
  bus.channel().postMessage({ v: 1, kind: 'stop-request', id: 'r', action: 'stopJob' });
  await flush();
  await vi.advanceTimersByTimeAsync(199);
  expect(channel.posted).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(channel.posted).toMatchObject([{ accepted: false }]);
  finish(true);
  await flush();
  expect(channel.posted).toHaveLength(1);
});

it('a preflight cancellation reports neither a delivery nor a failed write', async () => {
  const bus = new Bus();
  const locks = new FakeLocks();
  const session = fakeSession('BOARD-A');
  session.stopWritten = async () => 'not-needed' as const;
  new MachineStopService({ session, channel: bus.channel(), locks, instance: 'a' });
  session.open();
  await flush();
  const result = new TabStop({ channel: bus.channel(), locks, timers: realTimers, newId }).request('stopJob');
  await vi.advanceTimersByTimeAsync(STOP_ACK_TIMEOUT_MS);
  expect(await result).toMatchObject({ kind: 'no-machine', machines: [] });
});

it.each(['pause', 'spindleOff'] as const)('does not claim delivery when %s writes nothing', async action => {
  const { session, locks, bus } = setup();
  session.open();
  await flush();
  session.stopWritten = async () => false;
  const result = new TabStop({ channel: bus.channel(), locks, timers: realTimers, newId }).request(action);
  await vi.advanceTimersByTimeAsync(STOP_ACK_TIMEOUT_MS);
  expect(await result).toMatchObject({ kind: 'not-delivered', machines: [{ delivered: false }] });
});

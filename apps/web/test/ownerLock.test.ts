/**
 * The tab's own machine lock is never "another tab" (owner report
 * 2026-11-19; SAFETY §4.3 "Web Lock", H55: the tab whose worker holds the
 * lock is the controlling tab).
 *
 * The worker holds an owner lock named after its tab's token for as long as
 * it holds a machine lock: taken before it, let go after it. One lock query
 * then shows, without a race, which machine locks are this tab's own.
 */
import { confirmedRest } from '../src/machine-worker/restWitness.ts';
import { ReleaseEvidence } from '../src/live/releaseEvidence.ts';
import { describe, expect, it } from 'vitest';
import type { SessionSnapshot } from '@synthetos/machine';
import type { LockManagerLike } from '../src/machine-worker/stopChannel.ts';
import { MachineStopService, type StopSession } from '../src/machine-worker/stopService.ts';
import { ownerLockName, workerOwner } from '../src/machine-worker/ownerLock.ts';
import { MACHINE_WORKER_NAME, machineWorkerName } from '../src/machine-worker/client.ts';
import { LockWatcher, NO_ROLE, type Timers } from '../src/live/tabStop.ts';
import { startStopPaths } from '../src/live/stopBoot.ts';

class FakeLocks implements LockManagerLike {
  readonly held = new Map<string, () => void>();
  readonly released: string[] = [];
  request(name: string, _options: { readonly ifAvailable: true }, callback: (lock: unknown) => Promise<void>): Promise<void> {
    if (this.held.has(name)) return callback(null);
    let done!: () => void;
    const p = new Promise<void>((resolve) => (done = resolve));
    this.held.set(name, done);
    void callback({ name }).then(() => {
      this.held.delete(name);
      this.released.push(name);
      done();
    });
    return p;
  }
  query(): Promise<{ held: { name: string }[] }> {
    return Promise.resolve({ held: [...this.held.keys()].map((name) => ({ name })) });
  }
}


function session(id: string): StopSession & { open(): void; close(): void } {
  const listeners: (() => void)[] = [];
  let snapshot = { port: null, identity: null } as unknown as SessionSnapshot;
  const set = (patch: Record<string, unknown>): void => {
    snapshot = { ...snapshot, ...patch } as SessionSnapshot;
    for (const l of listeners) l();
  };
  return {
    get snapshot() {
      return snapshot;
    },
    subscribe: (l: () => void) => listeners.push(l),
    stopWritten: async () => true,
    open: () => set({ port: { kind: 'sim', usbVendorId: 1, usbProductId: 2 }, identity: { id } }),
    close: () => set({ port: null, identity: null }),
  };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const timers: Timers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };
const MACHINE = 'synthetos-machine:3Y2462-WWR';

function worker(locks: FakeLocks, owner: string | null): ReturnType<typeof session> {
  const s = session('3Y2462-WWR');
  new MachineStopService({ session: s, channel: null, locks, instance: 'w1', owner });
  return s;
}

describe('owner lock (machine.worker)', () => {
  it('is held from before the machine lock is taken until after it is let go', async () => {
    const locks = new FakeLocks();
    const s = worker(locks, 'tab-1');
    s.open();
    await flush();
    expect([...locks.held.keys()]).toEqual([ownerLockName('tab-1', MACHINE), MACHINE]);
    s.close();
    await flush();
    expect(locks.released).toEqual([MACHINE, ownerLockName('tab-1', MACHINE)]);
  });

  it('is let go when another tab already holds the machine lock', async () => {
    const locks = new FakeLocks();
    locks.held.set(MACHINE, () => undefined);
    const s = worker(locks, 'tab-1');
    s.open();
    await flush();
    expect([...locks.held.keys()]).toEqual([MACHINE]);
  });

  it('is not taken by a worker without a tab token', async () => {
    const locks = new FakeLocks();
    worker(locks, null).open();
    await flush();
    expect([...locks.held.keys()]).toEqual([MACHINE]);
  });
});

describe('LockWatcher with the own lock left out', () => {
  it("the tab's own worker lock is not observed and its release is not W29, even when the tab is not LIVE", async () => {
    const locks = new FakeLocks();
    const s = worker(locks, 'tab-1');
    const watcher = new LockWatcher({ locks, owner: 'tab-1', isLive: () => false, timers, onChange: () => undefined });
    s.open();
    await flush();
    await watcher.poll();
    expect(watcher.role).toEqual({ ...NO_ROLE, own: [MACHINE] });
    s.close();
    await flush();
    await watcher.poll();
    expect(watcher.role).toEqual(NO_ROLE);
  });

  it("another tab's worker lock still makes this tab an observer, and its release is still W29", async () => {
    const locks = new FakeLocks();
    const other = worker(locks, 'tab-2');
    const watcher = new LockWatcher({ locks, owner: 'tab-1', isLive: () => false, timers, onChange: () => undefined });
    other.open();
    await flush();
    await watcher.poll();
    expect(watcher.role).toEqual({ held: [MACHINE], own: [], released: [], observing: true });
    other.close();
    await flush();
    await watcher.poll();
    expect(watcher.role).toEqual({ held: [], own: [], released: [MACHINE], observing: false });
  });

  it('startStopPaths leaves out the locks of its own tab token', async () => {
    const locks = new FakeLocks();
    const s = worker(locks, 'tab-1');
    const paths = startStopPaths({ target: { addEventListener: () => undefined }, channel: null, locks, owner: 'tab-1', timers, newId: () => 'id', pauseOwnWorker: () => undefined });
    paths.watcher.stop();
    s.open();
    await flush();
    await paths.watcher.poll();
    expect(paths.watcher.role.observing).toBe(false);
  });
});

describe('tab token', () => {
  it('travels in the worker name and is read back inside the worker', () => {
    expect(machineWorkerName('tab-1')).toBe(`${MACHINE_WORKER_NAME}:tab-1`);
    expect(workerOwner(machineWorkerName('tab-1'))).toBe('tab-1');
    expect(workerOwner(MACHINE_WORKER_NAME)).toBeNull();
    expect(workerOwner('machine:')).toBeNull();
    expect(workerOwner(undefined)).toBeNull();
  });
});

it('identification retires only that owner’s provisional name, including a poll between locks', async () => {
  const locks = new FakeLocks();
  const watcher = new LockWatcher({ locks, owner: 'observer', isLive: () => false, timers, onChange: () => undefined });
  const hold = (owner: string, name: string) => {
    locks.held.set(name, () => undefined);
    locks.held.set(ownerLockName(owner, name), () => undefined);
  };
  const first = 'synthetos-machine:unidentified-first';
  const other = 'synthetos-machine:unidentified-other';
  hold('a', first);
  hold('b', other);
  await watcher.poll();
  locks.held.clear();
  await watcher.poll();
  expect(watcher.role.released).toEqual([]);
  hold('a', MACHINE);
  await watcher.poll();
  expect(watcher.role.released).toEqual([other]);
  expect(watcher.role.held).toEqual([MACHINE]);
});

it('retires requests quietly only for a fresh idle witness held by the same controller', async () => {
  const name = 'synthetos-machine:A';
  const owner = ownerLockName('alice', name);
  for (const witness of ['worker','other',null]) {
    let held = [{ name, clientId: 'worker' }, { name: owner, clientId: 'worker' }];
    if (witness) held.push({ name: 'synthetos_rest:alice:1:' + Date.now() + ':' + name, clientId: witness });
    const locks = { query: async () => ({held}), request: async () => {} };
    const watcher = new LockWatcher({ locks, owner: 'bob', isLive: () => false, timers, onChange: () => {} });
    await watcher.poll();
    held = [];
    await watcher.poll();
    expect(watcher.role.observing).toBe(false);
    expect(watcher.role.quietRelease === true).toBe(witness === 'worker');
  }
});

it('requires a recent, unrevoked observation for every released controller', () => {
  let send!: (event: { data: unknown }) => void;
  const name = 'synthetos-machine:A';
  const witness = (time: number) => 'synthetos_rest:alice:4:' + time + ':' + name;
  const evidence = new ReleaseEvidence({ postMessage: () => {}, addEventListener: (_, f) => { send = f; } });
  const seen = (time: number) => evidence.poll([name], [], new Map([['rest:' + name, witness(time)]]), evidence.generation);
  const release = (...names: string[]) => evidence.poll([], names, new Map(), evidence.generation);
  seen(Date.now() - 3001);
  expect(release(name)).toBe(false);
  seen(Date.now());
  expect(release(name, 'other')).toBe(false);
  seen(Date.now());
  send({ data: { kind: 'rest-revoked', name: witness(Date.now() + 1) } });
  expect(release(name)).toBe(false);
  seen(Date.now());
  evidence.clear();
  expect(release(name)).toBe(false);
});

it('cannot certify rest on an incomplete or conflicting snapshot', () => {
  const live = { machineClass: 'idle', hold: 0, vel: 0, qr: 32, spe: 0, spc: 0, sps: 0, cof: 0, com: 0, outputsOff: true };
  const ok = (change: object) => confirmedRest({ base: 'IDLE_HOMED', motion: null, settingWrite: null, classification: { dialectId: 'tinyg-en' }, overlays: [], live, ...change } as unknown as SessionSnapshot);
  expect(ok({})).toBe(true);
  for (const overlay of ['STALE','FAULT','LOST','ORPHANED_MOTION']) expect(ok({ overlays: [overlay] })).toBe(false);
  for (const change of [{ qr: 31 },{ vel: 1 },{ hold: 6 },{ machineClass: 'held' },{ com: 1 },{ spe: 1 },{ cof: undefined }]) {
    expect(ok({ live: { ...live, ...change } })).toBe(false);
  }
  for (const change of [{ base: 'PREAMBLE' },{ motion: {} },{ settingWrite: {} }]) expect(ok(change)).toBe(false);
});

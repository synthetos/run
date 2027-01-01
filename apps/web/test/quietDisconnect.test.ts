/**
 * An ordinary Disconnect at proven rest is a quiet release for the other tabs (SAFETY §4.3); anything else still takes
 * the proof of rest back, so they show W29. Worker and observer share the locks and the channel, as two tabs do.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSnapshot } from '@synthetos/machine';
import { LockWatcher, type Timers } from '../src/live/tabStop.ts';
import type { BroadcastChannelLike } from '../src/machine-worker/stopChannel.ts';
import { PORT_CLOSE_MS } from '../src/machine-worker/restWitness.ts';
import { MachineStopService,type StopSession } from '../src/machine-worker/stopService.ts';
import { FakeLocks } from './tabStopLocks.ts';

const timers: Timers = { setTimeout: () => 0, clearTimeout: () => undefined };
const MACHINE = 'synthetos-machine:BOARD';
const LIVE = { machineClass: 'idle', hold: 0, vel: 0, qr: 32, spe: 0, spc: 0, sps: 0, cof: 0, com: 0, outputsOff: true, lastRxAt: 1 };
const REST = { base: 'IDLE_UNHOMED', port: { kind: 'sim' }, identity: { id: 'BOARD' }, epoch: 1, motion: null, settingWrite: null, classification: { dialectId: 'tinyg-en' }, overlays: [], live: LIVE };
const GONE = { base: 'NOT_CONNECTED', port: null, identity: null, classification: null, live: {} };

/** All locks of one worker have the same holder. */
class OneHolder extends FakeLocks {
  override query(): Promise<{ held: { name: string; clientId: string }[] }> {
    return Promise.resolve({ held: [...this.held.keys()].map((name) => ({ name, clientId: 'worker' })) });
  }
}

async function twoTabs() {
  const listeners: ((event: { data: unknown }) => void)[] = [];
  const channel: BroadcastChannelLike = { postMessage: (data) => listeners.forEach((l) => l({ data })), addEventListener: (_type, l) => listeners.push(l) };
  const locks = new OneHolder();
  const changed: (() => void)[] = [];
  let snapshot = { base: 'NOT_CONNECTED', port: null, overlays: [] } as unknown as SessionSnapshot;
  /** What the port does when the session closes it. */
  const port = { closed: Promise.resolve(true) };
  const session: StopSession = { get snapshot() { return snapshot; }, subscribe: (l: () => void) => changed.push(l), stopWritten: async () => true, portReleased: () => port.closed };
  const flash = { on: false };
  new MachineStopService({ session, channel, locks, instance: 'w', owner: 'a', flashing: () => (flash.on ? { boardId: 'BOARD' } : null) });
  const watcher = new LockWatcher({ channel, locks, owner: 'b', isLive: () => false, timers, onChange: () => undefined });
  const set = async (patch: object) => {
    snapshot = { ...snapshot, ...patch } as SessionSnapshot;
    changed.forEach((l) => l());
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  await set(REST);
  await set({});
  await watcher.poll();
  expect(watcher.role.held).toEqual([MACHINE]);
  return { session, set, watcher, flash, port, locks, rest: () => [...locks.held.keys()].filter((name) => name.startsWith('synthetos_rest:')) };
}
type Tabs = Awaited<ReturnType<typeof twoTabs>>;

async function released({ watcher, rest }: Tabs): Promise<boolean> {
  await watcher.poll();
  expect(watcher.role.released).toEqual([MACHINE]);
  expect(rest()).toEqual([]);
  return watcher.role.quietRelease === true;
}

it('Disconnect at rest with all outputs off is quiet', async () => {
  const tabs = await twoTabs();
  expect(tabs.rest()).toHaveLength(1);
  await tabs.set(GONE);
  expect(await released(tabs)).toBe(true);
});

it.each<[string, (tabs: Tabs) => unknown]>([
  ['something was sent that can move or switch on, just before', ({ session }) => session.beforeActuation?.()],
  ['a job runs', ({ set }) => set({ base: 'RUNNING' })],
  ['the spindle is on', ({ set }) => set({ live: { ...LIVE, spe: 1, outputsOff: false } })],
  ['the reports stopped', ({ set }) => set({ overlays: ['STALE'] })],
])('is not quiet when %s', async (_why, before) => {
  const tabs = await twoTabs();
  await before(tabs);
  await tabs.set({ ...GONE, overlays: [] });
  expect(await released(tabs)).toBe(false);
});

it('a link that is lost is not quiet', async () => {
  const tabs = await twoTabs();
  await tabs.set({ ...GONE, overlays: ['LOST'] });
  expect(await released(tabs)).toBe(false);
});

describe('Disconnect at rest, by how the port closes (SAFETY §4.3: an uncertain close requires W29)', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('a close that fails is not quiet, whether the other tab looked before it failed or not', async () => {
    for (const looked of [false, true]) {
      const tabs = await twoTabs();
      let fail = (_closed: boolean) => undefined as void;
      tabs.port.closed = new Promise((resolve) => { fail = resolve; });
      await tabs.set(GONE);
      if (looked) expect(await released(tabs)).toBe(true);
      fail(false);
      await vi.advanceTimersByTimeAsync(0);
      expect(await released(tabs)).toBe(false);
    }
  });

  it('a close that never answers stops being quiet after its time', async () => {
    const tabs = await twoTabs();
    tabs.port.closed = new Promise(() => undefined);
    await tabs.set(GONE);
    await vi.advanceTimersByTimeAsync(PORT_CLOSE_MS - 1);
    expect(await released(tabs)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(await released(tabs)).toBe(false);
  });

  it('a close that takes a while and succeeds stays quiet', async () => {
    const tabs = await twoTabs();
    let done = (_closed: boolean) => undefined as void;
    tabs.port.closed = new Promise((resolve) => { done = resolve; });
    await tabs.set(GONE);
    await vi.advanceTimersByTimeAsync(400);
    expect(await released(tabs)).toBe(true);
    done(true);
    await vi.advanceTimersByTimeAsync(PORT_CLOSE_MS * 2);
    expect(await released(tabs)).toBe(true);
  });

  it('a tab that vanishes during the close is what it is at rest without a Disconnect: quiet', async () => {
    const tabs = await twoTabs();
    tabs.port.closed = new Promise(() => undefined);
    await tabs.set(GONE);
    // The worker is gone: its timers never run and it holds nothing.
    vi.clearAllTimers();
    for (const name of [...tabs.locks.held.keys()]) tabs.locks.drop(name);
    expect(await released(tabs)).toBe(true);
    await vi.advanceTimersByTimeAsync(PORT_CLOSE_MS * 2);
    expect(await released(tabs)).toBe(true);
  });

  it('a session that cannot say how its port closed is not quiet', async () => {
    const tabs = await twoTabs();
    (tabs.session as { portReleased?: unknown }).portReleased = undefined;
    await tabs.set(GONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(await released(tabs)).toBe(false);
  });
});

it('a firmware update takes the proof back, and its end is not quiet', async () => {
  const tabs = await twoTabs();
  tabs.flash.on = true;
  await tabs.set(GONE);
  await tabs.watcher.poll();
  expect(tabs.watcher.role.held).toEqual([MACHINE]);
  tabs.flash.on = false;
  await tabs.set({});
  expect(await released(tabs)).toBe(false);
});

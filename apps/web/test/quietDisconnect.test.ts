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

/** All locks of one worker have the same holder. Each worker has one board. */
class OneHolder extends FakeLocks {
  override query(): Promise<{ held: { name: string; clientId: string }[] }> {
    return Promise.resolve({ held: [...this.held.keys()].map((name) => ({ name, clientId: `worker ${name.split(':').at(-1)}` })) });
  }
}

/** The tab that controls the board `id`. */
function controlling(channel: BroadcastChannelLike, locks: OneHolder, { owner, id }: { owner: string; id: string }) {
  const changed: (() => void)[] = [];
  let snapshot = { base: 'NOT_CONNECTED', port: null, overlays: [] } as unknown as SessionSnapshot;
  /** What the port does when the session closes it. */
  const port = { closed: Promise.resolve(true) };
  const session: StopSession = { get snapshot() { return snapshot; }, subscribe: (l: () => void) => changed.push(l), stopWritten: async () => true, portReleased: () => port.closed };
  const flash = { on: false };
  new MachineStopService({ session, channel, locks, instance: `w${owner}`, owner, flashing: () => (flash.on ? { boardId: id } : null) });
  const set = async (patch: object) => {
    snapshot = { ...snapshot, ...patch } as SessionSnapshot;
    changed.forEach((l) => l());
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  const atRest = async () => {
    await set({ ...REST, identity: { id } });
    await set({});
  };
  return { session, set, flash, port, atRest };
}

async function twoTabs() {
  const listeners: ((event: { data: unknown }) => void)[] = [];
  const channel: BroadcastChannelLike = { postMessage: (data) => listeners.forEach((l) => l({ data })), addEventListener: (_type, l) => listeners.push(l) };
  const locks = new OneHolder();
  const tab = controlling(channel, locks, { owner: 'a', id: 'BOARD' });
  const watcher = new LockWatcher({ channel, locks, owner: 'b', isLive: () => false, timers, onChange: () => undefined });
  await tab.atRest();
  await watcher.poll();
  expect(watcher.role.held).toEqual([MACHINE]);
  return { ...tab, watcher, locks, channel, rest: () => [...locks.held.keys()].filter((name) => name.startsWith('synthetos_rest:')) };
}
type Tabs = Awaited<ReturnType<typeof twoTabs>>;

/** What the observing tab shows now: nothing, or the released boards with the calm line or W29. */
async function shown({ watcher }: Tabs): Promise<string> {
  await watcher.poll();
  const { released: gone, quietRelease } = watcher.role;
  return gone.length === 0 ? 'nothing' : `${quietRelease === true ? 'calm' : 'W29'}: ${gone.join()}`;
}

/** Disconnect at rest with a port that has not answered yet. Returns its answer. */
async function closing(tab: Pick<Tabs, 'port' | 'set'>): Promise<(closed: boolean) => Promise<void>> {
  let answer!: (closed: boolean) => void;
  tab.port.closed = new Promise((resolve) => { answer = resolve; });
  await tab.set(GONE);
  return async (closed) => { answer(closed); for (let i = 0; i < 10; i++) await Promise.resolve(); };
}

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

describe('OK on the calm line, before it is known how the port closed (CF-1)', () => {
  const CALM = `calm: ${MACHINE}`;
  const W29 = `W29: ${MACHINE}`;

  it('a close that fails after it brings W29, once', async () => {
    const tabs = await twoTabs();
    const answer = await closing(tabs);
    expect(await shown(tabs)).toBe(CALM);
    tabs.watcher.dismissReleased();
    expect(await shown(tabs)).toBe('nothing');
    await answer(false);
    expect(await shown(tabs)).toBe(W29);
    tabs.watcher.dismissReleased();
    expect(await shown(tabs)).toBe('nothing');
  });

  it('a close that succeeds brings nothing', async () => {
    const tabs = await twoTabs();
    const answer = await closing(tabs);
    await shown(tabs);
    tabs.watcher.dismissReleased();
    await answer(true);
    expect(await shown(tabs)).toBe('nothing');
  });

  it('W29 that was read is not said again', async () => {
    const tabs = await twoTabs();
    const answer = await closing(tabs);
    await answer(false);
    expect(await shown(tabs)).toBe(W29);
    tabs.watcher.dismissReleased();
    tabs.channel.postMessage({ kind: 'rest-revoked', name: `synthetos_rest:a:1:0:${MACHINE}` });
    expect(await shown(tabs)).toBe('nothing');
  });

  it('a board that was connected again: the old close says nothing about the new connection', async () => {
    const tabs = await twoTabs();
    const answer = await closing(tabs);
    await shown(tabs);
    tabs.watcher.dismissReleased();
    await tabs.atRest();
    expect(await shown(tabs)).toBe('nothing');
    await answer(false);
    expect(await shown(tabs)).toBe('nothing');
    expect(tabs.watcher.role.held).toEqual([MACHINE]);
  });

  it('with a second board: each close speaks for its own board only', async () => {
    const tabs = await twoTabs();
    const SECOND = 'synthetos-machine:SECOND';
    const other = controlling(tabs.channel, tabs.locks, { owner: 'c', id: 'SECOND' });
    await other.atRest();
    expect(await shown(tabs)).toBe('nothing');
    expect(tabs.watcher.role.held).toEqual([MACHINE, SECOND]);
    const first = await closing(tabs);
    expect(await shown(tabs)).toBe(CALM);
    tabs.watcher.dismissReleased();
    // The second board leaves rest while it is connected: nothing is said about the first.
    other.session.beforeActuation?.();
    expect(await shown(tabs)).toBe('nothing');
    await other.set({});
    await shown(tabs);
    const second = await closing(other);
    expect(await shown(tabs)).toBe(`calm: ${SECOND}`);
    tabs.watcher.dismissReleased();
    await first(false);
    expect(await shown(tabs)).toBe(W29);
    await second(true);
    expect(await shown(tabs)).toBe(W29);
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

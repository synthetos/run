/**
 * An ordinary Disconnect at proven rest is a quiet release for the other tabs (SAFETY §4.3); anything else still takes
 * the proof of rest back, so they show W29. Worker and observer share the locks and the channel, as two tabs do.
 */
import { expect, it } from 'vitest';
import type { SessionSnapshot } from '@synthetos/machine';
import { LockWatcher, type Timers } from '../src/live/tabStop.ts';
import type { BroadcastChannelLike } from '../src/machine-worker/stopChannel.ts';
import { MachineStopService, type StopSession } from '../src/machine-worker/stopService.ts';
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
  const session: StopSession = { get snapshot() { return snapshot; }, subscribe: (l: () => void) => changed.push(l), stopWritten: async () => true };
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
  return { session, set, watcher, flash, rest: () => [...locks.held.keys()].filter((name) => name.startsWith('synthetos_rest:')) };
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

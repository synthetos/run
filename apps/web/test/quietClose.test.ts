/**
 * Closing a tab at proven rest (TT-4). Chrome closes the port some milliseconds before the worker ends, so the worker
 * can still see its link go. The page has said before that it is leaving (pagePulse.ts): that is its own tab closing,
 * not a lost link. Everything else still takes the proof of rest back at once (SAFETY §4.3). With the real session.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { EN_APPROVED, JOBS_RELEASE } from '../../../packages/machine/test/jobHarness.ts';
import { harness } from '../../../packages/machine/test/sessionHarness.ts';
import { PORT } from '../../../packages/machine/test/simTransport.ts';
import { LockWatcher, type Timers } from '../src/live/tabStop.ts';
import type { BroadcastChannelLike } from '../src/machine-worker/stopChannel.ts';
import { MachineStopService } from '../src/machine-worker/stopService.ts';
import { FakeLocks } from './tabStopLocks.ts';

const timers: Timers = { setTimeout: () => 0, clearTimeout: () => undefined };
afterEach(() => void vi.restoreAllMocks());

class OneHolder extends FakeLocks {
  override query(): Promise<{ held: { name: string; clientId: string }[] }> {
    return Promise.resolve({ held: [...this.held.keys()].map((name) => ({ name, clientId: 'worker' })) });
  }
}

/** A connected board at rest in one tab, and another tab that has seen it. */
async function besideRest() {
  const h = harness('en', { device: { start: 'ready', rxm: 1, id: 'SIM-EN-0001' }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } } as Parameters<typeof harness>[1]);
  const clock = { shift: 0 };
  vi.spyOn(Date, 'now').mockImplementation(() => 1_800_000_000_000 + clock.shift + Math.floor(h.clock.now()));
  let taken = 0;
  const listeners: ((event: { data: unknown }) => void)[] = [({ data }) => { if ((data as { kind?: unknown }).kind === 'rest-revoked') taken += 1; }];
  const channel: BroadcastChannelLike = { postMessage: (data) => listeners.forEach((l) => l({ data })), addEventListener: (_type, l) => listeners.push(l) };
  const locks = new OneHolder();
  const stops = new MachineStopService({ session: h.session, channel, locks, instance: 'w', owner: 'a' });
  const watcher = new LockWatcher({ channel, locks, owner: 'b', isLive: () => false, timers, onChange: () => undefined });
  void h.session.connect(PORT);
  await h.run(4000);
  const look = async (ms: number) => { await h.run(ms); await watcher.poll(); };
  for (let i = 0; i < 8; i += 1) await look(250);
  expect([...locks.held.keys()].some((name) => name.startsWith('synthetos_rest:'))).toBe(true);
  const lost = async () => { h.endpoint.disconnect(); await h.run(5); expect(h.session.snapshot.overlays).toContain('LOST'); };
  /** The tab ends: the browser lets all its locks go at once. */
  const gone = async () => {
    for (const name of [...locks.held.keys()]) locks.drop(name);
    await watcher.poll();
    expect(watcher.role.released).toHaveLength(1);
    return watcher.role.quietRelease === true ? 'calm' : 'W29';
  };
  taken = 0;
  return { h, stops, look, lost, gone, clock, revoked: () => taken };
}

it('the tab is closing and its worker sees the port go: calm, also when the other tab looks in between', async () => {
  for (const between of [false, true]) {
    const { stops, look, lost, gone } = await besideRest();
    stops.pageLeaving();
    await lost();
    if (between) await look(20);
    expect(await gone()).toBe('calm');
  }
});

it('a lost link without a closing tab is W29', async () => {
  const { lost, gone } = await besideRest();
  await lost();
  expect(await gone()).toBe('W29');
});

it('a link lost before the tab closed is W29', async () => {
  const { stops, lost, gone } = await besideRest();
  await lost();
  stops.pageLeaving();
  expect(await gone()).toBe('W29');
});

it.each([
  ['a jog', { intent: 'jog', axes: { x: 1 }, distanceMm: 30, feed: 600 }],
  ['a typed move', { intent: 'typedMove', line: 'G1 X5 F200', lowZ: 'asTyped' }],
  ['the spindle switched on', { intent: 'spindleOn', output: 'spindle', direction: 'cw', rpm: 1000 }],
  ['coolant switched on', { intent: 'spindleOn', output: 'flood' }],
  ['a work zero', { intent: 'setWorkZero', axes: ['x'] }],
] as const)('%s on its way, before or after the tab says it is leaving, is W29', async (_what, request) => {
  for (const first of [true, false]) for (const ms of [0, 5, 30]) {
    const { h, stops, lost, gone } = await besideRest();
    if (first) stops.pageLeaving();
    expect(h.session.request(request)).toEqual({ allowed: true });
    await h.run(ms);
    if (!first) stops.pageLeaving();
    await lost();
    expect([first, ms, await gone()]).toEqual([first, ms, 'W29']);
  }
});

it('a proof that was too old when the page ended is taken back', async () => {
  const { stops, lost, clock, revoked } = await besideRest();
  clock.shift = 3000;
  stops.pageLeaving();
  clock.shift = 0;
  await lost();
  expect(revoked()).toBe(1);
});

it('a worker that lives on for 3 seconds: a link lost after that is a lost link again', async () => {
  for (const [looks, line] of [[4, 'calm'], [13, 'W29']] as const) {
    const { stops, look, lost, gone } = await besideRest();
    stops.pageLeaving();
    for (let i = 0; i < looks; i += 1) await look(250);
    await lost();
    expect([looks, await gone()]).toEqual([looks, line]);
  }
});

it('a worker that does not end after all gives no calm line later', async () => {
  const { stops, look, lost, gone } = await besideRest();
  stops.pageLeaving();
  await lost();
  for (let i = 0; i < 13; i += 1) await look(250);
  expect(await gone()).toBe('W29');
});

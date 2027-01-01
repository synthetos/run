/** T-S147, tabs and phones: what the worker hears about a press of Stop job, from the button to the session. */
import { expect, it, vi } from 'vitest';
import type { MachineSession, SessionSnapshot } from '@synthetos/machine';
import { startStopPaths } from '../src/live/stopBoot.ts';
import { StopControls } from '../src/live/stopControls.ts';
import type { Timers } from '../src/live/tabStop.ts';
import { PhoneWrites } from '../src/machine-worker/pendant/phoneWrites.ts';
import { parseBaseRequest } from '../src/machine-worker/rpc.ts';
import { parseStopRequest, type StopRequest } from '../src/machine-worker/stopChannel.ts';
import { pressId, pressSource, tabClock } from '../src/machine-worker/stopPress.ts';
import { MachineStopService, type StopSession } from '../src/machine-worker/stopService.ts';
import { workspaceRole } from '../src/machine-worker/workspaceRole.ts';
import { FakeChannel } from './tabStopChannel.ts';
import { FakeLocks } from './tabStopLocks.ts';

const UUID = '3f2b8a6e-0c1d-4e5f-8a9b-0c1d2e3f4a5b';
const AT = 1_798_700_000_123.7;
const stopJob = (id: string): StopRequest => ({ v: 1, kind: 'stop-request', id, action: 'stopJob' });

it('the id of a press carries its time, and an older tab takes the message as it is', () => {
  const id = pressId(UUID, AT);
  expect(id).toBe(`s.${UUID}.1798700000123`);
  expect(parseStopRequest(stopJob(id))).toEqual(stopJob(id));
  expect(pressSource(stopJob(id), AT + 40)).toEqual({ origin: { tabAgeMs: expect.closeTo(40.7, 3) as number }, press: id });
});

it('a request without the time, and any other action, says nothing', () => {
  for (const id of ['a', UUID, `p.${'1'.repeat(16)}.4`, `s.${UUID}.`, `s.${UUID}.12`, `s.${UUID}.1e12`]) expect(pressSource(stopJob(id), AT)).toBeUndefined();
  expect(pressSource({ ...stopJob(pressId(UUID, AT)), action: 'spindleOff' }, AT)).toBeUndefined();
});

function board() {
  const stopWritten = vi.fn<StopSession['stopWritten']>(async () => true);
  const job = { phase: 'running', startedAt: 5 };
  const snapshot = { epoch: 1, overlays: [], port: { kind: 'sim', usbVendorId: 1, usbProductId: 2 }, identity: { id: 'A' }, job, live: { pos: {}, mpo: {} } } as unknown as SessionSnapshot;
  return { snapshot, subscribe: () => undefined, stopWritten };
}

it('another tab: the worker passes on how long ago it was pressed', () => {
  const channel = new FakeChannel({ channels: [] });
  const session = board();
  new MachineStopService({ session, channel, locks: new FakeLocks(), instance: 'w' });
  const id = pressId(UUID, tabClock() - 300);
  channel.deliver(stopJob(id));
  channel.deliver(stopJob('plain'));
  const [first, second] = session.stopWritten.mock.calls;
  expect(first).toEqual(['stopJob', { origin: { tabAgeMs: expect.any(Number) as number }, press: id }]);
  const age = (first?.[1]?.origin as { tabAgeMs: number }).tabAgeMs;
  expect(age).toBeGreaterThanOrEqual(299);
  expect(age).toBeLessThan(1000);
  expect(second).toEqual(['stopJob', undefined]);
});

it('a phone: Stop job says so, Pause says nothing', async () => {
  const session = board();
  const writes = new PhoneWrites(session);
  await writes.write('1'.repeat(16), 'stopJob');
  await writes.write('1'.repeat(16), 'feedhold');
  expect(session.stopWritten.mock.calls).toEqual([['stopJob', { origin: 'phone' }], ['feedhold']]);
});

it('this tab: its own worker and every other hear the same press', () => {
  const timers: Timers = { setTimeout: () => 0, clearTimeout: () => undefined };
  const channel = new FakeChannel({ channels: [] });
  const own = vi.fn();
  const { stopControls, watcher } = startStopPaths({ target: { addEventListener: () => undefined }, channel, locks: new FakeLocks(), timers, newId: () => UUID, pauseOwnWorker: () => undefined, stopJobOwnWorker: own });
  watcher.stop();
  stopControls.setLive(true);
  const before = tabClock();
  stopControls.stopJob();
  const id = (channel.posted[0] as StopRequest).id;
  expect(own.mock.calls).toEqual([[id]]);
  const source = pressSource(stopJob(id), before);
  expect(Math.abs((source?.origin as { tabAgeMs: number }).tabAgeMs)).toBeLessThan(1000);
  stopControls.pause();
  expect(channel.posted[1]).toMatchObject({ id: UUID, action: 'pause' });
});

it('Stop job goes out even when its press cannot be named', () => {
  const timers: Timers = { setTimeout: () => 0, clearTimeout: () => undefined };
  const own = vi.fn();
  const broadcast = vi.fn(() => new Promise<never>(() => undefined));
  const controls = new StopControls({ broadcast, newPress: () => { throw new Error('no clock'); }, pauseOwnWorker: () => undefined, stopJobOwnWorker: own, timers });
  controls.setLive(true);
  controls.stopJob();
  expect(own.mock.calls).toEqual([[undefined]]);
  expect(broadcast.mock.calls).toEqual([['stopJob', undefined]]);
});

it('the page tells its worker the press with Stop job, and with nothing else', () => {
  const base = { v: 3, kind: 'intent', intent: 'stopJob' };
  expect(parseBaseRequest({ ...base, press: 'a' })).toEqual({ ...base, press: 'a' });
  for (const bad of [{ ...base, press: '' }, { ...base, press: 'x'.repeat(65) }, { ...base, press: 4 }, { ...base, intent: 'feedhold', press: 'a' }, { ...base, press: 'a', z: 1 }]) {
    expect(parseBaseRequest(bad), JSON.stringify(bad)).toBeNull();
  }
  const session = { stopJob: vi.fn((..._from: unknown[]) => ({ allowed: true })) };
  workspaceRole.intent(session as unknown as MachineSession, 'stopJob', 'a');
  workspaceRole.intent(session as unknown as MachineSession, 'stopJob');
  expect(session.stopJob.mock.calls).toEqual([['page', 'a'], []]);
});

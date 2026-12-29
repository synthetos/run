import { afterEach, expect, it, vi } from 'vitest';
import { initialState, snapshotOf } from '@synthetos/machine';
import { jobHarness, runUntil, start, writes } from '../../../packages/machine/test/jobHarness.ts';
import { MachineStopService, type StopSession } from '../src/machine-worker/stopService.ts';
import { FakeChannel } from './tabStopChannel.ts';
import { FakeLocks } from './tabStopLocks.ts';

afterEach(() => { vi.useRealTimers(); });

it('a repeated Pause after resume acknowledges the original write without holding again', async () => {
  const h = await jobHarness();
  const channel = new FakeChannel({ channels: [] });
  new MachineStopService({ session: h.session, channel, locks: new FakeLocks(), instance: 'worker' });
  await start(h, 'G21 G90\nG1 X50 F300\nM30');
  await h.run(500);
  const pause = { v: 1, kind: 'stop-request', id: 'first', action: 'pause' };
  channel.deliver(pause);
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'paused')).toBe(true);
  expect(channel.posted).toMatchObject([{ accepted: true }]);
  expect(h.session.request({ intent: 'resume' })).toEqual({ allowed: true });
  await h.run(500);
  expect(h.device.snapshot().hold).toBe(0);
  const before = writes(h).length;
  channel.deliver({ ...pause });
  await h.run(50);
  expect(writes(h).slice(before)).not.toContain('!');
  expect(channel.posted).toEqual([channel.posted[0], channel.posted[0]]);
  channel.deliver({ ...pause, id: 'fresh' });
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'paused')).toBe(true);
  expect(writes(h).slice(before)).toContain('!');
});

it('Pause and Stop job sharing an ID both write to the board, then neither replay writes', async () => {
  const h = await jobHarness();
  const channel = new FakeChannel({ channels: [] });
  new MachineStopService({ session: h.session, channel, locks: new FakeLocks(), instance: 'worker' });
  await start(h, 'G21 G90\nG1 X50 F300\nM30');
  await h.run(500);
  const pause = { v: 1, kind: 'stop-request', id: 'A', action: 'pause' };
  const stop = { ...pause, action: 'stopJob' };
  const from = writes(h).length;
  channel.deliver(pause);
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'paused')).toBe(true);
  expect(writes(h).slice(from)).toContain('!');
  const held = writes(h).length;
  channel.deliver(stop);
  expect(await runUntil(h, () => h.session.snapshot.job?.phase === 'stopped')).toBe(true);
  expect(writes(h).slice(held)).toContain('!');
  expect(channel.posted).toMatchObject([{ accepted: true }, { accepted: true }]);
  const stopped = writes(h).length;
  channel.deliver({ ...pause });
  channel.deliver({ ...stop });
  expect(writes(h)).toHaveLength(stopped);
  expect(channel.posted.slice(2)).toEqual(channel.posted.slice(0, 2));
});

function worker(stopWritten: StopSession['stopWritten']) {
  const channel = new FakeChannel({ channels: [] });
  const snapshot = { ...snapshotOf(initialState()), port: { kind: 'sim' as const, usbVendorId: 1, usbProductId: 2 } };
  const session = { snapshot, subscribe: () => undefined, stopWritten };
  new MachineStopService({ session, channel, locks: new FakeLocks(), instance: 'worker' });
  const send = (id: string, action = 'pause') => channel.deliver({ v: 1, kind: 'stop-request', id, action });
  return { send, replies: channel.posted };
}

it('shares a pending write and replays its timeout without resetting the deadline', async () => {
  vi.useFakeTimers();
  let calls = 0;
  const w = worker(() => {
    calls++;
    return new Promise<boolean>(() => undefined);
  });
  w.send('a');
  await vi.advanceTimersByTimeAsync(199);
  w.send('a');
  expect(w.replies).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  w.send('a');
  expect(w.replies).toMatchObject([{ accepted: false }, { accepted: false }, { accepted: false }]);
  expect(calls).toBe(1);
});

it('keeps pending and 1,024 completed ID/action pairs per worker, then eviction permits another stop', async () => {
  vi.useFakeTimers();
  let calls = 0;
  const w = worker(async () => ++calls === 1 ? new Promise<boolean>(() => undefined) : true);
  w.send('pending');
  for (let i = 0; i < 1024; i++) {
    w.send(String(i));
    await Promise.resolve();
  }
  w.send('0');
  w.send('pending');
  expect(calls).toBe(1025);
  w.send('next');
  await Promise.resolve();
  w.send('0');
  expect(calls).toBe(1027);
});

it('pending actions sharing an ID retain separate results and a worker restart allows another stop', async () => {
  const writes: string[] = [];
  const open = () => worker(async intent => {
    writes.push(intent);
    return intent === 'stopJob' ? 'not-needed' as const : true;
  });
  const w = open();
  w.send('a', 'pause');
  w.send('a', 'stopJob');
  await Promise.resolve();
  w.send('a', 'stopJob');
  w.send('a', 'pause');
  open().send('a', 'stopJob');
  expect(writes).toEqual(['feedhold', 'stopJob', 'stopJob']);
  expect(w.replies).toMatchObject([{ accepted: true }, { accepted: 'not-needed' }, { accepted: 'not-needed' }, { accepted: true }]);
});

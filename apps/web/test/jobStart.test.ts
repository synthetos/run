/** Start waits for the job record, for a short time, and a stop pressed meanwhile wins (P1-1). */
import { afterEach, expect, it, vi } from 'vitest';
import { JobRecords } from '../src/machine-worker/jobRecords.ts';
import { JobStart, RECORD_WAIT_MS } from '../src/machine-worker/jobStart.ts';
import { MachineWorkerHost } from '../src/machine-worker/host.ts';
import { approvedBuildsFor } from '../src/machine-worker/approval.ts';
import { releaseFor } from '../src/machine-worker/motionFlag.ts';
import { refusal, type MachineReply, type MachineRequest } from '../src/machine-worker/rpc.ts';
import { confirmFor, jobHarness, jobLines, load, runUntil, writes, zigzag } from '../../../packages/machine/test/jobHarness.ts';
import { pack } from '../../../packages/pendant-wire/src/packing.ts';
import { MachineStopService } from '../src/machine-worker/stopService.ts';
import { TestClock } from './machineWorkerClock.ts';
import { FakeChannel } from './tabStopChannel.ts';
import { FakeLocks } from './tabStopLocks.ts';
import { BENCH_ORIGIN, BoardTransport, classifyWith, COMMITTED_MANIFEST, DESKTOP_NAVIGATOR, settle, source, VALID_NOW } from './machineWorkerFixtures.ts';

vi.stubGlobal('navigator', DESKTOP_NAVIGATOR);
afterEach(() => vi.restoreAllMocks());

const turn = () => new Promise(resolve => setTimeout(resolve, 0));

/** A real session with a loaded job, and a store that answers when `stored` is called. */
async function ready() {
  const store = new Set<string>();
  const records = new JobRecords(store);
  let stored = () => {};
  const gate = new Promise<void>(resolve => { stored = resolve; });
  const h = await jobHarness();
  h.session.subscribe(() => records.observe(h.session.state));
  await load(h, zigzag(30));
  const clock = new TestClock();
  const start = new JobStart({ expect: async id => { await records.expect(id); await gate; }, decided: (s, ok) => records.decided(s, ok) }, clock);
  const from = writes(h).length;
  const send = vi.fn((): MachineReply => {
    const decision = h.session.startJob([], confirmFor(h));
    return decision.allowed ? { v: 3, ok: true, kind: 'job' } as MachineReply : refusal('job', 'denied', decision.reason);
  });
  const reply = start.run(h.session, send);
  return { h, store, clock, start, stored, send, reply, sent: () => writes(h).slice(from) };
}

it('nothing of the job is asked or sent until the record is stored, and the record is there before the first line', async () => {
  const r = await ready();
  await r.h.run(200);
  await turn();
  expect(r.send).not.toHaveBeenCalled();
  expect(r.h.session.snapshot.job?.phase).toBe('ready');
  r.stored();
  expect(await r.reply).toMatchObject({ ok: true });
  expect(r.store.size).toBe(1);
  expect(await runUntil(r.h, () => jobLines(r.h).length > 0)).toBe(true);
  expect(r.store.size).toBe(1);
  // The timer of the wait is not left behind.
  expect(r.clock.timers.size).toBe(0);
});

it('a store that hangs keeps the job back only for the limit', async () => {
  const r = await ready();
  r.clock.advance(RECORD_WAIT_MS - 1);
  await turn();
  expect(r.send).not.toHaveBeenCalled();
  r.clock.advance(1);
  expect(await r.reply).toMatchObject({ ok: true });
  expect(await runUntil(r.h, () => jobLines(r.h).length > 0)).toBe(true);
});

it('a store that refuses the write does not stop the job', async () => {
  const store = new Set<string>();
  store.add = () => { throw new Error('quota'); };
  const h = await jobHarness();
  await load(h, zigzag(4));
  const send = vi.fn((): MachineReply => ({ v: 3, ok: true, kind: 'job' } as MachineReply));
  expect(await new JobStart(new JobRecords(store), new TestClock()).run(h.session, send)).toMatchObject({ ok: true });
  expect(send).toHaveBeenCalledTimes(1);
});

it.each(['stopJob', 'feedhold', 'spindleOffNow'] as const)('%s during the wait acts at once, no line goes out and no record stays', async intent => {
  const r = await ready();
  expect(r.h.session[intent]().allowed).toBe(true);
  await r.h.run(100);
  // Written while the store still has not answered.
  expect(r.sent()).toContain(intent === 'spindleOffNow' ? 'M5' : '!');
  r.stored();
  expect(await r.reply).toMatchObject({ ok: false, message: 'The job did not start.' });
  await r.h.run(5000);
  expect(r.send).not.toHaveBeenCalled();
  expect(r.sent().filter(line => line.startsWith('N'))).toEqual([]);
  await turn();
  expect(r.store.size).toBe(0);
});

it.each([['stopJob', '!'], ['pause', '!'], ['spindleOff', 'M5']] as const)('%s from another tab during the wait acts at once, and the job does not start', async (action, line) => {
  const r = await ready();
  const channel = new FakeChannel({ channels: [] });
  new MachineStopService({ session: r.h.session, channel, locks: new FakeLocks(), instance: 'worker' });
  channel.deliver({ v: 1, kind: 'stop-request', id: 'other-tab', action });
  await r.h.run(100);
  expect(r.sent()).toContain(line);
  expect(channel.posted).toMatchObject([{ id: 'other-tab', accepted: true }]);
  r.stored();
  expect(await r.reply).toMatchObject({ ok: false, message: 'The job did not start.' });
  await r.h.run(5000);
  expect(r.send).not.toHaveBeenCalled();
  expect(jobLines(r.h)).toEqual([]);
});

it('a lost link or another file during the wait does not start the job', async () => {
  const lost = await ready();
  lost.h.endpoint.disconnect();
  await lost.h.run(100);
  lost.stored();
  await lost.reply;
  await lost.h.run(1000);
  expect(jobLines(lost.h)).toEqual([]);
  expect(lost.store.size).toBe(0);
  const other = await ready();
  await load(other.h, zigzag(5), 'other.nc');
  other.stored();
  expect(await other.reply).toMatchObject({ ok: false });
  expect(other.send).not.toHaveBeenCalled();
});

it('a start the session refuses leaves no record, and is not held up with no job loaded', async () => {
  const r = await ready();
  r.send.mockReturnValue(refusal('job', 'denied', 'no'));
  r.stored();
  expect(await r.reply).toMatchObject({ ok: false, message: 'no' });
  await turn();
  expect(r.store.size).toBe(0);
  const h = await jobHarness();
  const send = vi.fn(() => refusal('job', 'denied', 'No job is loaded and checked.'));
  void new JobStart({ expect: () => new Promise(() => {}), decided: () => {} }, new TestClock()).run(h.session, send);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each(['stopJob', 'feedhold', 'spindleOffNow'] as const)('%s between the press and the request refuses the start', async intent => {
  const h = await jobHarness();
  await load(h, zigzag(4));
  const pressed = h.session.homeCheck.stops;
  h.session[intent]();
  await h.run(100);
  const start = new JobStart(new JobRecords(new Set<string>()), new TestClock());
  const send = vi.fn((): MachineReply => ({ v: 3, ok: true, kind: 'job' } as MachineReply));
  expect(await start.run(h.session, send, pressed)).toMatchObject({ ok: false, message: 'The job did not start.' });
  expect(send).not.toHaveBeenCalled();
  expect(await start.run(h.session, send, h.session.homeCheck.stops)).toMatchObject({ ok: true });
});

it.each([['Pause', 1], ['Stop job', 4]])('%s on a phone between the press and the request refuses the start', async (_name, action) => {
  const h = await jobHarness();
  await load(h, zigzag(4));
  const pressed = h.session.homeCheck.stops;
  const service = new MachineStopService({ session: h.session, instance: 'local', channel: null, locks: null });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(service.machine!));
  const machine = new DataView(digest).getUint32(0, true) || 1;
  const port = { close() {}, onmessage: null, postMessage() {} } as unknown as MessagePort;
  await service.attachPhone(port);
  const session = '12'.repeat(16);
  const from = (data: unknown) => port.onmessage!({ data } as MessageEvent);
  from({ kind: 'open', session, pendantId: 'ab'.repeat(8), n: 1, clientKind: 2, features: 0, choices: 1 });
  const bytes = pack({ from: 'phone', channel: 'relay', axes: 7, features: 0 }, [{ id: 4, machine, opId: 1, action, target: 0 }]);
  from({ kind: 'records', session, channel: 'relay', pathGen: 1, bytes });
  await turn();
  expect(h.session.homeCheck.stops).toBe(pressed + 1);
  await h.run(100);
  const send = vi.fn((): MachineReply => ({ v: 3, ok: true, kind: 'job' } as MachineReply));
  const start = new JobStart(new JobRecords(new Set<string>()), new TestClock());
  expect(await start.run(h.session, send, pressed)).toMatchObject({ ok: false, message: 'The job did not start.' });
  expect(send).not.toHaveBeenCalled();
});

it('while Start waits, only stops and notes pass', async () => {
  const r = await ready();
  const ask = (request: unknown) => r.start.refuse(request as MachineRequest);
  for (const request of [
    { kind: 'motion', command: { op: 'jog' } }, { kind: 'motion', command: { op: 'setZero' } }, { kind: 'motion', command: { op: 'spindleOn' } },
    { kind: 'job', command: { op: 'start' } }, { kind: 'job', command: { op: 'load' } }, { kind: 'settingWrite' }, { kind: 'flash' },
  ]) expect(ask(request), JSON.stringify(request)).toMatchObject({ ok: false, message: 'This job is already running.' });
  const passes = [{ kind: 'intent', intent: 'stopJob' }, { kind: 'intent', intent: 'feedhold' }, { kind: 'intent', intent: 'spindleOffNow' }, { kind: 'close' }, { kind: 'status' },
    { kind: 'motion', command: { op: 'jogRelease' } }, { kind: 'motion', command: { op: 'spindleOff' } }, { kind: 'motion', command: { op: 'coolantOff' } }, { kind: 'job', command: { op: 'lineModeMemory' } }];
  for (const request of passes) expect(ask(request), JSON.stringify(request)).toBeNull();
  r.stored();
  await r.reply;
  expect(ask({ kind: 'motion', command: { op: 'jog' } })).toBeNull();
});

it('the worker: Stop job goes through while Start waits, and the job then does not start', async () => {
  const t = new BoardTransport();
  const host = new MachineWorkerHost(source('fake', () => t), new TestClock(), undefined,
    { file: COMMITTED_MANIFEST, origin: BENCH_ORIGIN, verify: (f, o) => approvedBuildsFor(f, { origin: o, now: VALID_NOW }) }, releaseFor(BENCH_ORIGIN));
  await classifyWith(t, host);
  await host.handle({ v: 3, kind: 'job', command: { op: 'load', name: 'a.nc', text: 'G21 G90\nG1 X1 F100\nM30\n', c22: false } });
  await settle();
  expect(host.session.snapshot.job).not.toBeNull();
  let stored = () => {};
  vi.spyOn(JobRecords.prototype, 'expect').mockReturnValue(new Promise(resolve => { stored = resolve; }));
  const from = t.writes.length;
  const reply = host.handle({ v: 3, kind: 'job', command: { op: 'start', breakpoints: [], confirm: { unhomed: true, workZero: true, spindle: true, travel: null } } });
  expect(await host.handle({ v: 3, kind: 'motion', command: { op: 'setZero', axes: ['x'] } })).toMatchObject({ ok: false, message: 'This job is already running.' });
  expect(await host.handle({ v: 3, kind: 'intent', intent: 'stopJob' })).toMatchObject({ ok: true });
  await settle();
  expect(t.writes.slice(from)).toContain('!');
  stored();
  expect(await reply).toMatchObject({ ok: false, message: 'The job did not start.' });
  // The page is told the count, and a start pressed before that stop is refused.
  const posted: { stops?: number }[] = [];
  await host.handle({ v: 3, kind: 'subscribe' }, { postMessage: message => { posted.push(message as { stops?: number }); } });
  const { stops } = posted.at(-1)!;
  expect(stops).toBe(host.session.homeCheck.stops);
  const late = { op: 'start', breakpoints: [], confirm: { unhomed: true, workZero: true, spindle: true, travel: null }, stops: stops! - 1 };
  expect(await host.handle({ v: 3, kind: 'job', command: late })).toMatchObject({ ok: false, message: 'The job did not start.' });
});

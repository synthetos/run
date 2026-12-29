import { MachineWorkerCore } from '../src/machine-worker/hostCore.ts';
import { workspaceRole } from '../src/machine-worker/workspaceRole.ts';
import type { Transport } from '@synthetos/machine';
import { expect, it } from 'vitest';
import { MachineWorkerHost } from '../src/machine-worker/host.ts';

const port = { usbVendorId: 1027, usbProductId: 24597, grantIndex: 0 };
const desktop = { userAgent: 'X11 Linux x86_64' };

it('allows status during a pending prepare and rejects a superseded selection', async () => {
  let resolve!: (t: Transport) => void;
  const waiting = new Promise<Transport>(done => { resolve = done; });
  const unused = (): never => { throw new Error('a stale transport must never be used'); };
  let calls = 0;
  const host = new MachineWorkerHost({
    kind: 'serial', request: () => ++calls === 1 ? waiting : Promise.resolve(null),
  }, undefined, desktop);
  const first = host.handle({ v: 3, kind: 'prepare', port });
  expect(calls).toBe(1);
  expect(await host.handle({ v: 3, kind: 'status' })).toMatchObject({ ok: true, status: { source: 'serial' } });
  const refused = { v: 3, kind: 'prepare', ok: false, code: 'unavailable', message: 'the granted ports changed or the selection expired' };
  expect(await host.handle({ v: 3, kind: 'prepare', port })).toEqual(refused);
  resolve({ open: unused, close: unused, writeLine: unused, info: unused, onDisconnect: unused,
    readable: { [Symbol.asyncIterator]: unused } });
  expect(await first).toEqual(refused);
  expect(calls).toBe(2);
});

it('refuses unconfirmed serial open before invoking the transport provider and clears opening', async () => {
  let calls = 0;
  const host = new MachineWorkerHost({ kind: 'serial', request: async () => { calls++; return null; } }, undefined, desktop);
  for (const preparation of [undefined, 1]) {
    const request = { v: 3, kind: 'open', port, ...(preparation ? { preparation } : {}) };
    expect(await host.handle(request)).toEqual({
      v: 3, kind: 'open', ok: false, code: 'unavailable', message: 'no confirmed port selection',
    });
  }
  expect(calls).toBe(0);
  expect(await host.handle({ v: 3, kind: 'subscribe' })).toEqual({
    v: 3, kind: 'subscribe', ok: false, code: 'invalid-request', message: 'subscribe needs a reply port',
  });
});

it('replies to status before prepare, then finishes prepare before a second microtask turn', async () => {
  const events: string[] = [];
  const host = new MachineWorkerHost({
    kind: 'serial',
    request: () => {
      events.push('request');
      return Promise.resolve(null);
    },
  }, undefined, desktop);
  const prepare = host.handle({ v: 3, kind: 'prepare', port }).then(reply => {
    events.push(reply.kind);
    expect(reply.ok).toBe(false);
  });
  const status = host.handle({ v: 3, kind: 'status' }).then(reply => {
    events.push(reply.kind);
    expect(reply.ok).toBe(true);
  });
  const tick = Promise.resolve().then(() => { events.push('tick 1'); }).then(() => { events.push('tick 2'); });
  await Promise.all([prepare, status, tick]);
  expect(events).toEqual(['request', 'status', 'tick 1', 'prepare', 'tick 2']);
});

it('returns an immediate open refusal before a following status reply', async () => {
  const host = new MachineWorkerHost({ kind: 'serial', request: async () => null }, undefined, desktop);
  const replies: string[] = [];
  const first = host.handle({ v: 3, kind: 'open', port }).then(r => replies.push(r.kind));
  const second = host.handle({ v: 3, kind: 'status' }).then(r => replies.push(r.kind));
  await Promise.all([first, second]);
  expect(replies).toEqual(['open', 'status']);
});

it('blocks prepare during open and releases it after Disconnect cancels the attempt', async () => {
  let finish!: () => void;
  const pending = new Promise<null>(resolve => { finish = () => resolve(null); });
  // Open loads interrupted searches first. Synchronize with the actual transport request.
  let requested!: () => void;
  const started = new Promise<void>(resolve => { requested = resolve; });
  let calls = 0;
  const host = new MachineWorkerHost({
    kind: 'fake', request: () => {
      requested();
      return ++calls === 1 ? pending : Promise.resolve(null);
    },
  }, undefined, desktop);
  const opening = host.handle({ v: 3, kind: 'open', port });
  const prepare = { v: 3, kind: 'prepare', port };
  expect(await host.handle(prepare)).toMatchObject({ ok: false, code: 'unavailable', message: 'A connection is opening.' });
  await started;
  expect(calls).toBe(1);
  await host.handle({ v: 3, kind: 'close' });
  finish();
  expect(await opening).toMatchObject({ ok: false, message: 'Connection cancelled.' });
  expect(await host.handle(prepare)).toMatchObject({ ok: false, message: 'the granted ports changed or the selection expired' });
  expect(calls).toBe(2);
});

it('converts a synchronous parser throw into a rejected reply and still answers status', async () => {
  const fault = new Error('parse failed');
  const host = new MachineWorkerCore({
    ...workspaceRole,
    parse(data) {
      if (data === null) throw fault;
      return workspaceRole.parse(data);
    },
  }, { kind: 'fake', request: async () => null }, undefined, desktop);
  await expect(host.handle(null)).rejects.toBe(fault);
  expect(await host.handle({ v: 3, kind: 'status' })).toMatchObject({ ok: true, kind: 'status' });
});

it('refuses opening while the firmware update owns the port', async () => {
  const host = new MachineWorkerHost({ kind: 'fake', request: async () => null }, undefined, desktop);
  Object.defineProperty(host.flash, 'busy', { value: true });
  expect(await host.handle({ v: 3, kind: 'open', port })).toMatchObject({
    ok: false, code: 'unavailable', message: 'A firmware update is using the port.',
  });
});

it('gives the firmware page restriction before any setting lock', async () => {
  const { FirmwareWorkerHost } = await import('../src/machine-worker/firmwareHost.ts');
  const host = new FirmwareWorkerHost({ kind: 'fake', request: async () => null }, undefined, desktop);
  host.flash.lockReason = () => 'secondary lock';
  expect(await host.handle({ v: 3, kind: 'settingWrite', key: 'x', value: 1, guard: { boardId: 'EN-1', epoch: 1, fb: 450.01, fbs: null, writeId: 0, expected: { x: 16000 } } })).toMatchObject({
    ok: false, code: 'denied', message: 'Only the settings restore required by this firmware update may write settings.',
  });
});

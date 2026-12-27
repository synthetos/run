import { describe, expect, it, vi } from 'vitest';
import type { Transport } from '@synthetos/machine';
import { memoryBootloaderMarks } from '../src/machine-worker/bootloaderMark.ts';
import { MachineWorkerHost, realClock } from '../src/machine-worker/host.ts';
import { MAX_BOARD_ID_LENGTH, MAX_READ_TOKENS, parseRequest, type SnapshotMessage } from '../src/machine-worker/rpc.ts';
import { openConfirmedPort } from '../src/live/mount.ts';
import { createTransportSource } from '../src/machine-worker/transport.ts';
import { PHASE_1_RELEASE } from '@synthetos/safety';
import { BoardTransport, source, settle, PORT, OPEN, STATUS, DESKTOP_NAVIGATOR } from './machineWorkerFixtures.ts';
import { TestClock } from './machineWorkerClock.ts';

vi.stubGlobal('navigator', DESKTOP_NAVIGATOR);

/**
 * `machine.worker` request handling (ROADMAP P0-14, P1-02): the strict
 * request parser, and `MachineWorkerHost` driving the read-only
 * `MachineSession`. The browser-level behaviour (the worker starts under the
 * production CSP and Trusted Types, refuses `open` in production, runs the
 * session against the mock board in the fake-serial build) is asserted by
 * the Playwright suites in tools/e2e.
 */
describe('parseRequest', () => {
  it.each(['close', 'status', 'subscribe', 'transcript'])('accepts exactly { v: 3, kind: %s }', (kind) => {
    expect(parseRequest({ v: 3, kind })).toEqual({ v: 3, kind });
    expect(parseRequest({ kind, v: 3 })).toEqual({ v: 3, kind });
  });

  it('accepts open with a port selector, and an optional board id of the selected machine', () => {
    expect(parseRequest(OPEN)).toEqual({ ...OPEN, boardId: null, previousSessionEnded: false });
    expect(parseRequest({ ...OPEN, boardId: 'ABC-1' })).toEqual({ ...OPEN, boardId: 'ABC-1', previousSessionEnded: false });
    expect(parseRequest({ ...OPEN, boardId: null })).toEqual({ ...OPEN, boardId: null, previousSessionEnded: false });
  });

  it('accepts open with previousSessionEnded (W6), a boolean only', () => {
    expect(parseRequest({ ...OPEN, previousSessionEnded: true })).toEqual({ ...OPEN, boardId: null, previousSessionEnded: true });
    expect(parseRequest({ ...OPEN, boardId: 'ABC-1', previousSessionEnded: false })).toEqual({ ...OPEN, boardId: 'ABC-1', previousSessionEnded: false });
    expect(parseRequest({ ...OPEN, previousSessionEnded: 'yes' })).toBeNull();
    expect(parseRequest({ ...OPEN, previousSessionEnded: 1 })).toBeNull();
  });

  it('accepts the window intents and bounded reads', () => {
    for (const intent of ['feedhold', 'stopJob', 'spindleOffNow', 'ackFault', 'acknowledgeLost']) {
      expect(parseRequest({ v: 3, kind: 'intent', intent })).toEqual({ v: 3, kind: 'intent', intent });
    }
    expect(parseRequest({ v: 3, kind: 'read', tokens: ['posx', 'mpox'] })).toEqual({ v: 3, kind: 'read', tokens: ['posx', 'mpox'] });
  });

  it.each([
    ['null', null],
    ['a string', 'open'],
    ['an array', [1, 'open']],
    ['a missing version', { kind: 'status' }],
    ['the Phase 0 version', { v: 2, kind: 'status' }],
    ['a string version', { v: '3', kind: 'status' }],
    ['an unknown kind', { v: 3, kind: 'write' }],
    ['an inherited kind', { v: 3, kind: 'toString' }],
    ['open without a port', { v: 3, kind: 'open' }],
    ['open with a port name instead of a selector', { v: 3, kind: 'open', port: 'COM3' }],
    ['open with a malformed selector', { v: 3, kind: 'open', port: { ...PORT, grantIndex: -1 } }],
    ['open with an extra key', { ...OPEN, baudRate: 1200 }],
    ['open with an empty board id', { ...OPEN, boardId: '' }],
    ['open with a numeric board id', { ...OPEN, boardId: 7 }],
    ['open with a long board id', { ...OPEN, boardId: 'x'.repeat(MAX_BOARD_ID_LENGTH + 1) }],
    ['close with a port', { v: 3, kind: 'close', port: PORT }],
    ['a class instance', Object.assign(Object.create({ x: 1 }) as object, { v: 3, kind: 'status' })],
    ['an intent the window may not send (reset)', { v: 3, kind: 'intent', intent: 'resetController' }],
    ['an intent the session sends itself (enq)', { v: 3, kind: 'intent', intent: 'enq' }],
    ['a motion intent', { v: 3, kind: 'intent', intent: 'jog' }],
    ['an intent with an extra key', { v: 3, kind: 'intent', intent: 'feedhold', force: true }],
    ['a read without tokens', { v: 3, kind: 'read' }],
    ['a read of nothing', { v: 3, kind: 'read', tokens: [] }],
    ['a read of a string', { v: 3, kind: 'read', tokens: 'posx' }],
    ['a read of a number', { v: 3, kind: 'read', tokens: [1] }],
    ['a read of an empty token', { v: 3, kind: 'read', tokens: [''] }],
    ['a read of a long token', { v: 3, kind: 'read', tokens: ['x'.repeat(17)] }],
    ['a read of too many tokens', { v: 3, kind: 'read', tokens: Array.from({ length: MAX_READ_TOKENS + 1 }, () => 'posx') }],
    ['a read with an array subclass', { v: 3, kind: 'read', tokens: Object.setPrototypeOf(['posx'], Object.create(Array.prototype) as object) }],
  ])('refuses %s', (_label, data) => {
    expect(parseRequest(data)).toBeNull();
  });
});

describe('the release transport seam (P1-01: Web Serial)', () => {
  it('is the Web Serial source: kind serial, and no granted port here (Node has no navigator.serial), so request() resolves null', async () => {
    const s = createTransportSource();
    expect(s.kind).toBe('serial');
    expect(await s.request(PORT)).toBeNull();
    expect(Object.isFrozen(s)).toBe(true);
  });

  it('so the worker answers open with unavailable and stays idle', async () => {
    const host = new MachineWorkerHost(createTransportSource());
    expect(await host.handle(OPEN)).toEqual({ v: 3, ok: false, kind: 'open', code: 'unavailable', message: 'no confirmed port selection' });
    expect(await host.handle(STATUS)).toMatchObject({ v: 3, ok: true, kind: 'status', status: { source: 'serial', state: 'idle', session: { base: 'NOT_CONNECTED' } } });
  });
});

describe('T-S77: open is refused on a mobile OS before the transport source is asked', () => {
  const ANDROID = { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', userAgentData: { mobile: true, platform: 'Android' } };

  it('Android with Web Serial: refused with the platform reason; the port is never requested', async () => {
    const s = source('serial', () => new BoardTransport());
    const host = new MachineWorkerHost(s, realClock(), ANDROID);
    const reply = await host.handle(OPEN);
    expect(reply).toMatchObject({ ok: false, kind: 'open', code: 'platform' });
    expect((reply as { message: string }).message).toContain('not available on phone or tablet operating systems');
    expect(s.requests).toBe(0);
    expect(host.session.snapshot.base).toBe('NOT_CONNECTED');
  });

  it('ChromeOS and an unknown OS are refused too; the default reads the worker navigator', async () => {
    const cros = new MachineWorkerHost(source('serial', () => new BoardTransport()), realClock(), { userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/140.0.0.0' });
    expect(await cros.handle(OPEN)).toMatchObject({ code: 'platform' });
    const none = new MachineWorkerHost(source('serial', () => new BoardTransport()), realClock(), {});
    expect(await none.handle(OPEN)).toMatchObject({ code: 'platform' });
    vi.stubGlobal('navigator', ANDROID);
    try {
      expect(await new MachineWorkerHost(source('serial', () => new BoardTransport())).handle(OPEN)).toMatchObject({ code: 'platform' });
    } finally {
      vi.stubGlobal('navigator', DESKTOP_NAVIGATOR);
    }
  });

  it('Pause is still answered on a refused platform (stops are never gated)', async () => {
    const host = new MachineWorkerHost(source('serial', () => new BoardTransport()), realClock(), ANDROID);
    expect(await host.handle(OPEN)).toMatchObject({ code: 'platform' });
    const reply = await host.handle({ v: 3, kind: 'intent', intent: 'feedhold' });
    // The same answer the session gives on a desktop host that was never opened: the platform rule adds nothing to it.
    const desktop = new MachineWorkerHost(source('serial', () => new BoardTransport()), realClock(), DESKTOP_NAVIGATOR);
    expect(reply).toEqual(await desktop.handle({ v: 3, kind: 'intent', intent: 'feedhold' }));
    expect(reply).toMatchObject({ kind: 'intent' });
    expect(reply).not.toMatchObject({ code: 'platform' });
  });
});

describe('P1-07: the position from the connect-time read and pushed reports, and the drift report', () => {
  it('parses exactly { v: 3, kind: drift, epoch } with a whole, non-negative epoch', () => {
    expect(parseRequest({ v: 3, kind: 'drift', epoch: 2 })).toEqual({ v: 3, kind: 'drift', epoch: 2 });
    expect(parseRequest({ v: 3, kind: 'drift', epoch: 2, resolved: true })).toEqual({ v: 3, kind: 'drift', epoch: 2, resolved: true });
    expect(parseRequest({ v: 3, kind: 'drift', epoch: 2, resolved: false })).toBeNull();
    for (const bad of [{ v: 3, kind: 'drift' }, { v: 3, kind: 'drift', epoch: -1 }, { v: 3, kind: 'drift', epoch: 1.5 }, { v: 3, kind: 'drift', epoch: '1' }, { v: 3, kind: 'drift', epoch: 1, extra: 1 }]) {
      expect(parseRequest(bad)).toBeNull();
    }
  });

  it('the host never polls: after the connect-time read nothing is written while idle, and drift raises NEEDS_REVIEW', async () => {
    const clock = new TestClock();
    const t = new BoardTransport();
    const host = new MachineWorkerHost(source('fake', () => t), clock);
    clock.advance(2000);
    expect(t.writes).toEqual([]);
    await host.handle(OPEN);
    await settle();
    expect(host.session.snapshot.base).toBe('CONNECTED_UNKNOWN');
    expect(t.writes).toContain('{"mpo":null}\n');
    expect(t.writes).toContain('{"spe":null}\n');
    const after = t.writes.length;
    clock.advance(4000);
    await settle();
    // Push-driven (amendment 2026-11-02): no mpo or readout poll; the watchdog's fallback ask comes only after 5 s.
    expect(t.writes.slice(after)).toEqual([]);
    expect(host.session.snapshot.live.mpo).toMatchObject({ x: 3.5 });
    expect(host.session.snapshot.live.spe).toBe(0);

    const epoch = host.session.snapshot.epoch;
    expect(await host.handle({ v: 3, kind: 'drift', epoch: epoch + 1 })).toEqual({ v: 3, ok: true, kind: 'drift' });
    expect(host.session.snapshot.overlays).not.toContain('NEEDS_REVIEW');
    expect(await host.handle({ v: 3, kind: 'drift', epoch })).toEqual({ v: 3, ok: true, kind: 'drift' });
    expect(host.session.snapshot.overlays).toContain('NEEDS_REVIEW');
    // Kept as the reference (C23): resolved for this link only (OD-13 §5).
    expect(await host.handle({ v: 3, kind: 'drift', epoch: epoch + 1, resolved: true })).toEqual({ v: 3, ok: true, kind: 'drift' });
    expect(host.session.snapshot.overlays).toContain('NEEDS_REVIEW');
    expect(await host.handle({ v: 3, kind: 'drift', epoch, resolved: true })).toEqual({ v: 3, ok: true, kind: 'drift' });
    expect(host.session.snapshot.overlays).not.toContain('NEEDS_REVIEW');
  });

  it('every posted snapshot carries its DRO view, computed on the worker clock, and the lag thresholds of its silence window', async () => {
    const clock = new TestClock();
    const t = new BoardTransport();
    const host = new MachineWorkerHost(source('fake', () => t), clock);
    const posted: SnapshotMessage[] = [];
    await host.handle({ v: 3, kind: 'subscribe' }, { postMessage: (m) => posted.push(m) });
    expect(posted[0]?.dro.machineSource).toEqual({ label: 'status report', at: null, ageMs: null, lag: 'none' });
    expect(posted[0]?.lag).toEqual({ amberMs: 5600, redMs: 7000 });
    await host.handle(OPEN);
    await settle();
    clock.advance(500);
    await settle();
    clock.advance(100);
    const last = posted.at(-1) as SnapshotMessage;
    expect(last.dro.axes[0]).toMatchObject({ axis: 'x', machine: 3.5 });
    expect(last.dro.machineSource.label).toBe('status report');
  });
});


describe('serial selection preparation', () => {
  it('does not acquire or open a live port without preparation', async () => {
    const board = new BoardTransport();
    const s = source('serial', () => board);
    const host = new MachineWorkerHost(s, new TestClock(), undefined, null, PHASE_1_RELEASE, memoryBootloaderMarks());
    expect(await host.handle(OPEN)).toMatchObject({ ok: false, code: 'unavailable' });
    expect(s.requests).toBe(0);
    expect(board.opened).toEqual([]);
  });

  it('holds the prepared unopened transport, consumes its ticket once, and never reselects', async () => {
    const board = new BoardTransport();
    const replacement = new BoardTransport();
    let current = board;
    const s = source('serial', () => current);
    const host = new MachineWorkerHost(s, new TestClock(), undefined, null, PHASE_1_RELEASE, memoryBootloaderMarks());
    const prep = await host.handle({ v: 3, kind: 'prepare', port: PORT });
    expect(prep).toMatchObject({ ok: true, kind: 'prepare' });
    expect(board.opened).toEqual([]);
    if (!prep.ok || prep.kind !== 'prepare') throw new Error('no preparation');
    current = replacement;
    expect(await host.handle({ ...OPEN, preparation: prep.preparation })).toMatchObject({ ok: true });
    expect(board.opened).toHaveLength(1);
    expect(replacement.opened).toEqual([]);
    expect(s.requests).toBe(1);
    await host.handle({ v: 3, kind: 'close' });
    expect(await host.handle({ ...OPEN, preparation: prep.preparation })).toMatchObject({ ok: false });
  });
});


it('the UI confirms only after worker preparation, and never opens after a failed confirmation', async () => {
  for (const valid of [false, true]) {
    const calls: string[] = [];
    const result = await openConfirmedPort(async (request) => {
      calls.push(request.kind);
      if (request.kind === 'prepare') return { v: 3, ok: true, kind: 'prepare', preparation: 7 };
      expect(request).toMatchObject({ kind: 'open', preparation: 7, previousSessionEnded: true });
      return { v: 3, ok: true, kind: 'open', info: { kind: 'sim' } };
    }, PORT, async () => { calls.push('confirm'); return valid; }, true);
    expect(result.ok).toBe(valid);
    expect(calls).toEqual(valid ? ['prepare', 'confirm', 'open'] : ['prepare', 'confirm']);
  }
});

it('serial preparations expire, are bound to the selector, and are invalidated by disconnect', async () => {
  const board = new BoardTransport();
  const clock = new TestClock();
  const s = source('serial', () => board);
  const host = new MachineWorkerHost(s, clock);
  const prep = await host.handle({ v: 3, kind: 'prepare', port: PORT });
  if (!prep.ok || prep.kind !== 'prepare') throw new Error('no preparation');
  expect(await host.handle({ ...OPEN, preparation: prep.preparation, port: { ...PORT, grantIndex: 1 } })).toMatchObject({ ok: false });
  clock.advance(15_000);
  expect(await host.handle({ ...OPEN, preparation: prep.preparation })).toMatchObject({ ok: false });
  const fresh = await host.handle({ v: 3, kind: 'prepare', port: PORT });
  if (!fresh.ok || fresh.kind !== 'prepare') throw new Error('no preparation');
  await host.handle({ v: 3, kind: 'close' });
  expect(await host.handle({ ...OPEN, preparation: fresh.preparation })).toMatchObject({ ok: false });
  expect(board.opened).toEqual([]);
});

it('a late preparation cannot replace a newer one or survive a disconnect', async () => {
  for (const disconnect of [false, true]) {
    const old = new BoardTransport();
    const fresh = new BoardTransport();
    let resolve!: (port: Transport) => void;
    let calls = 0;
    const host = new MachineWorkerHost({ kind: 'serial', request: () => ++calls === 1 ? new Promise<Transport>((r) => { resolve = r; }) : Promise.resolve(fresh) }, new TestClock(), undefined, null, PHASE_1_RELEASE, memoryBootloaderMarks());
    const first = host.handle({ v: 3, kind: 'prepare', port: PORT });
    const second = await host.handle({ v: 3, kind: 'prepare', port: PORT });
    if (disconnect) await host.handle({ v: 3, kind: 'close' });
    resolve(old);
    expect(await first).toMatchObject({ ok: false });
    if (!second.ok || second.kind !== 'prepare') throw new Error('no preparation');
    expect((await host.handle({ ...OPEN, preparation: second.preparation })).ok).toBe(!disconnect);
    expect(old.opened).toEqual([]);
    await host.handle({ v: 3, kind: 'close' });
  }
});

it('copies snapshot arrays and refuses malformed preparation tickets', () => {
  const grantSnapshot = ['1027:24597'];
  const parsed = parseRequest({ v: 3, kind: 'prepare', port: { ...PORT, grantSnapshot } });
  grantSnapshot[0] = '1:2';
  expect(parsed).toMatchObject({ port: { grantSnapshot: ['1027:24597'] } });
  for (const preparation of [undefined, null, 0, -1, 1.5, '1', Number.MAX_SAFE_INTEGER + 1]) expect(parseRequest({ ...OPEN, preparation })).toBeNull();
  expect(parseRequest({ v: 3, kind: 'prepare', port: PORT, extra: 1 })).toBeNull();
});

it('preparation never waits ahead of safety intents, and late or non-idle selections refuse', async () => {
  const board = new BoardTransport();
  const clock = new TestClock();
  let resolve!: (port: Transport) => void;
  const host = new MachineWorkerHost({ kind: 'serial', request: () => new Promise<Transport>((r) => { resolve = r; }) }, clock);
  const pending = host.handle({ v: 3, kind: 'prepare', port: PORT });
  expect(await host.handle({ v: 3, kind: 'intent', intent: 'feedhold' })).toMatchObject({ kind: 'intent' });
  clock.advance(15_000);
  resolve(board);
  expect(await pending).toMatchObject({ ok: false });
  expect(board.opened).toEqual([]);
  const live = new MachineWorkerHost(source('fake', () => new BoardTransport()), new TestClock());
  await live.handle(OPEN);
  expect(await live.handle({ v: 3, kind: 'prepare', port: PORT })).toMatchObject({ ok: false });
  await live.handle({ v: 3, kind: 'close' });
  const mobile = new MachineWorkerHost(source('serial', () => board), new TestClock(), { userAgent: 'Android' });
  expect(await mobile.handle({ v: 3, kind: 'prepare', port: PORT })).toMatchObject({ code: 'platform' });
});

it('the UI never opens on missing, throwing or refused confirmation', async () => {
  const call = vi.fn(async () => ({ v: 3 as const, ok: true as const, kind: 'prepare' as const, preparation: 1 }));
  expect((await openConfirmedPort(call, PORT, undefined, false)).ok).toBe(false);
  expect(call).not.toHaveBeenCalled();
  expect((await openConfirmedPort(call, PORT, () => Promise.reject(new Error('gone')), false)).ok).toBe(false);
  expect(call).toHaveBeenCalledTimes(1);
  const confirm = vi.fn(async () => true);
  expect((await openConfirmedPort(async () => ({ v: 3, ok: false, kind: 'prepare', code: 'unavailable', message: 'gone' }), PORT, confirm, false)).ok).toBe(false);
  expect(confirm).not.toHaveBeenCalled();
});


it.each(['motion', 'job'] as const)('rejects a %s envelope with a second request field', kind => {
  const command = kind === 'motion' ? { op: 'resume' } : { op: 'resume', skip: false, spindleRestart: false };
  expect(parseRequest({ v: 3, kind, command })).not.toBeNull();
  expect(parseRequest({ v: 3, kind, command, port: PORT })).toBeNull();
});

import { describe, expect, it, vi } from 'vitest';
import { SESSION_BAUD_RATES, SESSION_OPEN_OPTIONS } from '@synthetos/machine';
import { MachineWorkerHost, SNAPSHOT_INTERVAL_MS, realClock, workerState } from '../src/machine-worker/host.ts';
import { type SnapshotMessage } from '../src/machine-worker/rpc.ts';
import { openRequest } from '../src/live/mount.ts';
import { BoardTransport, source, settle, PORT, OPEN, STATUS, DESKTOP_NAVIGATOR } from './machineWorkerFixtures.ts';
import { TestClock } from './machineWorkerClock.ts';

vi.stubGlobal('navigator', DESKTOP_NAVIGATOR);

describe('MachineWorkerHost', () => {
  it('refuses an invalid message without asking the source for anything', async () => {
    const s = source('fake', () => new BoardTransport());
    const host = new MachineWorkerHost(s);
    expect(await host.handle({ ...OPEN, baudRate: 1200 })).toMatchObject({ ok: false, kind: 'invalid', code: 'invalid-request' });
    expect(s.requests).toBe(0);
  });

  it('opens through the guard with the session options, probes from {sr:null}, and reports the session in status', async () => {
    const t = new BoardTransport();
    const host = new MachineWorkerHost(source('fake', () => t));
    expect(await host.handle(OPEN)).toEqual({ v: 3, ok: true, kind: 'open', info: { kind: 'sim', usbVendorId: 0x0403, usbProductId: 0x6015 } });
    expect(t.opened).toEqual([SESSION_OPEN_OPTIONS]);
    expect([...SESSION_BAUD_RATES]).toEqual([SESSION_OPEN_OPTIONS.baudRate]);
    await settle();
    expect(t.writes[0]).toBe('{sr:null}\n');
    expect(t.writes.every((w) => /^\{"?[a-z0-9_]+"?:null\}\n$/.test(w))).toBe(true);
    expect(await host.handle(STATUS)).toMatchObject({
      status: { source: 'fake', state: 'open', session: { base: 'CONNECTED_UNKNOWN', classification: { dialectId: 'tinyg-en', mode: 'readOnly' }, identity: { id: 'EN-1' } } },
    });
  });

  it('a W6 marker (previousSessionEnded) makes the connect start in the UNKNOWN overlay (SAFETY §3); a plain open does not', async () => {
    // The window's open request carries the W6 state (mount.ts openRequest).
    expect(openRequest(PORT, true)).toEqual({ ...OPEN, boardId: null, previousSessionEnded: true });
    const marked = new MachineWorkerHost(source('fake', () => new BoardTransport()));
    expect(await marked.handle(openRequest(PORT, true))).toMatchObject({ ok: true, kind: 'open' });
    await settle();
    const after = await marked.handle(STATUS);
    if (!after.ok || after.kind !== 'status') throw new Error('status refused');
    expect(after.status.session?.overlays).toContain('UNKNOWN');

    const plain = new MachineWorkerHost(source('fake', () => new BoardTransport()));
    await plain.handle(OPEN);
    await settle();
    const fresh = await plain.handle(STATUS);
    if (!fresh.ok || fresh.kind !== 'status') throw new Error('status refused');
    expect(fresh.status.session?.overlays).not.toContain('UNKNOWN');
  });

  it('transcript (P1-08): refused before any open; after one, the {t, dir, hex} JSONL of exactly the bytes written and received', async () => {
    const t = new BoardTransport();
    const host = new MachineWorkerHost(source('fake', () => t));
    expect(await host.handle({ v: 3, kind: 'transcript' })).toMatchObject({ ok: false, kind: 'transcript', code: 'unavailable', message: 'no port has been opened in this session' });
    await host.handle(OPEN);
    await settle();
    const reply = await host.handle({ v: 3, kind: 'transcript' });
    if (!reply.ok || reply.kind !== 'transcript') throw new Error('transcript refused');
    const lines = reply.jsonl.trimEnd().split('\n').map((l) => JSON.parse(l) as { t: number; dir: string; hex: string });
    expect(lines).toHaveLength(reply.events);
    const hexText = (h: string): string => new TextDecoder().decode(Uint8Array.from(h.match(/../g) ?? [], (b) => Number.parseInt(b, 16)));
    expect(lines.filter((l) => l.dir === 'tx').map((l) => hexText(l.hex))).toEqual(t.writes);
    expect(lines.some((l) => l.dir === 'rx')).toBe(true);
  });

  it('passes the selected machine\'s board id: a different board is BLOCKED and nothing more is written', async () => {
    const t = new BoardTransport();
    const host = new MachineWorkerHost(source('fake', () => t));
    await host.handle({ ...OPEN, boardId: 'OTHER' });
    await settle();
    expect(host.session.snapshot).toMatchObject({ base: 'BLOCKED', blocked: { expected: 'OTHER', reported: 'EN-1' } });
    expect(t.writes).toHaveLength(12);
  });
});

describe('MachineWorkerHost: port selection', () => {
  it('never opens a port the guard refuses: the Arduino Due programming port', async () => {
    const t = new BoardTransport({ kind: 'sim', usbVendorId: 0x2341, usbProductId: 0x003d });
    const host = new MachineWorkerHost(source('fake', () => t));
    const reply = await host.handle(OPEN);
    expect(reply).toMatchObject({ ok: false, kind: 'open', code: 'unavailable' });
    expect(reply).toHaveProperty('message', expect.stringContaining('(refused-port)'));
    expect(t.opened).toEqual([]);
    expect(await host.handle(STATUS)).toMatchObject({ status: { state: 'idle' } });
  });

  it('reports a port that fails to open, and returns to idle', async () => {
    const t = new BoardTransport();
    t.failOpen = new Error('NetworkError: Failed to open serial port.');
    const host = new MachineWorkerHost(source('fake', () => t));
    expect(await host.handle(OPEN)).toMatchObject({ v: 3, ok: false, kind: 'open', code: 'unavailable', message: expect.stringContaining('Could not open the port.') });
    expect(await host.handle(STATUS)).toMatchObject({ status: { state: 'idle' } });
  });

  it('answers unavailable when no port is chosen or the source fails', async () => {
    expect(await new MachineWorkerHost(source('serial', () => null)).handle({ v: 3, kind: 'prepare', port: PORT })).toMatchObject({ code: 'unavailable', message: 'the granted ports changed or the selection expired' });
    expect(await new MachineWorkerHost(source('none', () => null)).handle(OPEN)).toMatchObject({ code: 'unavailable', message: 'this build cannot connect to a controller' });
    const failing = new MachineWorkerHost(source('serial', () => Promise.reject(new Error('picker dismissed')) as Promise<never>));
    expect(await failing.handle({ v: 3, kind: 'prepare', port: PORT })).toMatchObject({ code: 'unavailable', message: 'the granted ports could not be verified' });
  });

  it('a second open while one is open is denied by the allow-matrix, without asking the source again', async () => {
    const s = source('fake', () => new BoardTransport());
    const host = new MachineWorkerHost(s);
    const [first, second] = await Promise.all([host.handle(OPEN), host.handle(OPEN)]);
    expect(first).toMatchObject({ ok: true });
    expect(second).toMatchObject({ ok: false, code: 'denied', message: 'Already connected.', decision: { reason: 'Already connected.', remedy: 'Disconnect first.' } });
    expect(s.requests).toBe(1);
  });

  it('close is the session Disconnect; afterwards a fresh link can be opened', async () => {
    const links: BoardTransport[] = [];
    const host = new MachineWorkerHost(
      source('fake', () => {
        const t = new BoardTransport();
        links.push(t);
        return t;
      }),
    );
    await host.handle(OPEN);
    await settle();
    expect(await host.handle({ v: 3, kind: 'close' })).toEqual({ v: 3, ok: true, kind: 'close' });
    expect(links[0]?.closed).toBe(1);
    expect(await host.handle(STATUS)).toMatchObject({ status: { state: 'idle', session: { base: 'NOT_CONNECTED' } } });
    expect(await host.handle({ v: 3, kind: 'close' })).toMatchObject({ ok: false, code: 'denied' });
    expect(await host.handle(OPEN)).toMatchObject({ ok: true });
    expect(links).toHaveLength(2);
  });

  it('a dropped link is LOST: the port is closed, and acknowledging it returns to idle', async () => {
    const t = new BoardTransport();
    const host = new MachineWorkerHost(source('fake', () => t));
    await host.handle(OPEN);
    await settle();
    t.disconnect();
    await settle();
    expect(t.closed).toBe(1);
    expect(await host.handle(STATUS)).toMatchObject({ status: { state: 'lost', session: { overlays: ['LOST', 'READ_ONLY'] } } });
    expect(await host.handle({ v: 3, kind: 'intent', intent: 'feedhold' })).toMatchObject({ ok: false, code: 'denied' });
    expect(await host.handle({ v: 3, kind: 'intent', intent: 'acknowledgeLost' })).toEqual({ v: 3, ok: true, kind: 'intent' });
    expect(await host.handle(STATUS)).toMatchObject({ status: { state: 'idle' } });
  });
});

describe('MachineWorkerHost: safety and reads', () => {
  it('Pause, Stop job and Spindle off write only !, and are answered at once even while a close is still pending', async () => {
    const t = new BoardTransport();
    const host = new MachineWorkerHost(source('fake', () => t));
    await host.handle(OPEN);
    await settle();
    for (const intent of ['feedhold', 'stopJob', 'spindleOffNow']) {
      expect(await host.handle({ v: 3, kind: 'intent', intent })).toEqual({ v: 3, ok: true, kind: 'intent' });
    }
    await settle();
    expect(t.writes.slice(-3)).toEqual(['!', '!', '!']);
    expect(host.session.snapshot.notices.adviseEstop).toBe(true);
    // A close whose port takes its time: a Pause sent meanwhile is decided at once, not queued behind it.
    let release: () => void = () => undefined;
    t.closeGate = new Promise((r) => (release = r));
    const closing = host.handle({ v: 3, kind: 'close' });
    const pause = await host.handle({ v: 3, kind: 'intent', intent: 'feedhold' });
    expect(pause).toMatchObject({ ok: false, code: 'denied' });
    release();
    expect(await closing).toMatchObject({ ok: true });
  });

  it('ackFault is decided by the session (no fault: denied with the matrix reason)', async () => {
    const host = new MachineWorkerHost(source('fake', () => new BoardTransport()));
    await host.handle(OPEN);
    await settle();
    expect(await host.handle({ v: 3, kind: 'intent', intent: 'ackFault' })).toMatchObject({ ok: false, code: 'denied', decision: { reason: 'There is no fault to acknowledge here.' } });
  });

  it('read sends only allowlisted GETs; anything else is denied with the reason', async () => {
    const t = new BoardTransport();
    const host = new MachineWorkerHost(source('fake', () => t));
    await host.handle(OPEN);
    await settle();
    expect(await host.handle({ v: 3, kind: 'read', tokens: ['md'] })).toMatchObject({ ok: false, code: 'denied', message: 'Not on the tinyg-en read allowlist: "md".' });
    expect(await host.handle({ v: 3, kind: 'read', tokens: ['posx'] })).toEqual({ v: 3, ok: true, kind: 'read' });
    await settle();
    expect(t.writes.at(-1)).toBe('{"posx":null}\n');
    expect(host.session.snapshot.values['posx']).toMatchObject({ value: 12.5, status: 0 });
  });

  it('subscribe needs a reply port; with one, the snapshot is posted at once and then at most every 50 ms, the last never dropped', async () => {
    const clock = new TestClock();
    const t = new BoardTransport();
    t.silent = true;
    const host = new MachineWorkerHost(source('fake', () => t), clock);
    expect(await host.handle({ v: 3, kind: 'subscribe' })).toMatchObject({ ok: false, code: 'invalid-request' });
    const posted: SnapshotMessage[] = [];
    expect(await host.handle({ v: 3, kind: 'subscribe' }, { postMessage: (m) => posted.push(m) })).toEqual({ v: 3, ok: true, kind: 'subscribe' });
    expect(posted.map((m) => m.snapshot.base)).toEqual(['NOT_CONNECTED']);
    await host.handle(OPEN);
    await settle();
    // Several state changes inside one interval: one trailing post with the latest snapshot.
    expect(posted).toHaveLength(1);
    clock.advance(SNAPSHOT_INTERVAL_MS);
    expect(posted.map((m) => m.snapshot.base)).toEqual(['NOT_CONNECTED', 'IDENTIFYING']);
    expect(posted[1]).toMatchObject({ v: 3, kind: 'snapshot' });
    // Long after the last post, a change is posted at once.
    clock.advance(10 * SNAPSHOT_INTERVAL_MS);
    expect(posted).toHaveLength(2);
    clock.advance(2999);
    await settle();
    expect(posted.at(-1)?.snapshot.overlays).toEqual(['ORPHANED_MOTION']);
  });
});

describe('MachineWorkerHost: subscription lifecycle', () => {
  it('a subscriber port that throws is dropped; the session carries on', async () => {
    const clock = new TestClock();
    const host = new MachineWorkerHost(source('fake', () => new BoardTransport()), clock);
    let calls = 0;
    let posted!: () => void;
    const secondPost = new Promise<void>(resolve => { posted = resolve; });
    let connected!: () => void;
    const connectedState = new Promise<void>(resolve => { connected = resolve; });
    const unsubscribe = host.session.subscribe(snapshot => {
      if (snapshot.base === 'CONNECTED_UNKNOWN') connected();
    });
    await host.handle({ v: 3, kind: 'subscribe' }, {
      postMessage: () => {
        calls++;
        if (calls > 1) {
          posted();
          throw new Error('port closed');
        }
      },
    });
    clock.advance(SNAPSHOT_INTERVAL_MS);
    // Opening includes asynchronous pre-checks. Await the operation and actual
    // post rather than guessing how many event-loop turns they need on CI.
    expect(await host.handle(OPEN)).toMatchObject({ ok: true });
    clock.advance(SNAPSHOT_INTERVAL_MS);
    await Promise.all([secondPost, connectedState]);
    unsubscribe();
    expect(calls).toBe(2);
    expect(host.session.snapshot.base).toBe('CONNECTED_UNKNOWN');
    // Another state change must still work without retrying the dropped port.
    expect(await host.handle({ v: 3, kind: 'close' })).toMatchObject({ ok: true });
    clock.advance(SNAPSHOT_INTERVAL_MS);
    await settle();
    expect(calls).toBe(2);
    expect(host.session.snapshot.base).toBe('NOT_CONNECTED');
  });

  it('a new subscriber replaces the old one', async () => {
    const host = new MachineWorkerHost(source('fake', () => null), new TestClock());
    const a: SnapshotMessage[] = [];
    const b: SnapshotMessage[] = [];
    await host.handle({ v: 3, kind: 'subscribe' }, { postMessage: (m) => a.push(m) });
    await host.handle({ v: 3, kind: 'subscribe' }, { postMessage: (m) => b.push(m) });
    expect([a.length, b.length]).toEqual([1, 1]);
  });

  it('passes the chosen port to the source, unchanged', async () => {
    const s = source('serial', () => new BoardTransport());
    const host = new MachineWorkerHost(s);
    await host.handle({ v: 3, kind: 'prepare', port: { usbVendorId: 0x2341, usbProductId: 0x003e, grantIndex: 3 } });
    expect(s.selectors).toEqual([{ usbVendorId: 0x2341, usbProductId: 0x003e, grantIndex: 3 }]);
  });

  it('workerState maps the session to the Phase 0 link words', () => {
    const snap = (base: string, overlays: string[] = []) => ({ base, overlays }) as unknown as Parameters<typeof workerState>[0];
    expect(workerState(snap('NOT_CONNECTED'))).toBe('idle');
    expect(workerState(snap('PORT_REQUEST'))).toBe('opening');
    expect(workerState(snap('OPENING'))).toBe('opening');
    expect(workerState(snap('IDENTIFYING'))).toBe('open');
    expect(workerState(snap('CONNECTED_UNKNOWN', ['LOST']))).toBe('lost');
  });

  it('realClock uses the worker timers', async () => {
    const clock = realClock();
    const start = clock.now();
    await new Promise<void>((resolve) => clock.setTimeout(resolve, 1));
    expect(clock.now()).toBeGreaterThanOrEqual(start);
    const id = clock.setTimeout(() => {
      throw new Error('cancelled timer fired');
    }, 1);
    clock.clearTimeout(id);
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
});

it.each(['requesting', 'unavailable', 'contended'] as const)('an open port accepts Pause during lock state %s', async kind => {
  const board = new BoardTransport();
  const host = new MachineWorkerHost(source('fake', () => board));
  await host.handle(OPEN);
  await settle();
  host.lockChanged({ kind, name: 'synthetos-machine:EN-1' });
  const posted: SnapshotMessage[] = [];
  await host.handle({ v: 3, kind: 'subscribe' }, { postMessage: m => posted.push(m) });
  expect(posted[0]?.observer).toBe(kind === 'contended');
  expect(await host.handle({ v: 3, kind: 'intent', intent: 'feedhold' })).toMatchObject({ ok: true });
  await settle();
  expect(board.writes).toContain('!');
});

it.each(['open', 'break'])('an unmarked %s failure refuses without implying a bootloader or sending normal traffic', async kind => {
  const t = new BoardTransport();
  if (kind === 'open') t.failOpen = new Error("Failed to execute 'open' on 'SerialPort': Failed to open serial port.");
  else t.feed(new DOMException('Break received.', 'BreakError'));
  const host = new MachineWorkerHost(source('fake', () => t));
  const reply = await host.handle(OPEN);
  expect(t.writes).toEqual([]);
  expect(t.opened.length).toBeLessThanOrEqual(1);
  expect(reply).toMatchObject({ ok: false, message: kind === 'open'
    ? 'Could not open the port. If another tab or app is using it, disconnect there first.'
    : 'A serial break interrupted the connection check. Try Connect again.' });
});

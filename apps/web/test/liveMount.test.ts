import { LiveEntry, type LiveEntryDeps, type PortChoice } from '../src/live/liveEntry.ts';
/** Public mount contract, also exercised against the inline implementation at c82ed1ea. */
import { afterEach, expect, it, vi } from 'vitest';
import { mountLiveEntry, type MountOptions } from '../src/live/mount.ts';
import { mountFirmware, type FirmwareHub } from '../src/live/firmwareHub.ts';
import { memoryDeviceSafety, openDeviceSafety } from '../src/live/deviceSafety.ts';
import { LiveReadout, type ReadoutPhase } from '../src/live/readout.ts';
import { SettingsBackup } from '../src/live/backup.ts';
import { SettingsApplier } from '../src/live/settingsApply.ts';
import { ConsoleReader } from '../src/live/consoleRead.ts';
import { AlarmTone } from '../src/machine-ui/alarm.ts';
import { callMachineWorker } from '../src/machine-worker/client.ts';
import { RPC_VERSION, type MachineRequest } from '../src/machine-worker/rpc.ts';
import type { LiveActions, LiveView } from '../src/workspace/model.ts';
import type { LiveMarkerView } from '../src/preview/PreviewPanel.tsx';

vi.mock('../src/machine-worker/client.ts', () => ({ callMachineWorker: vi.fn() }));
vi.mock('../src/live/firmwareHub.ts', () => ({ mountFirmware: vi.fn() }));
vi.mock('../src/live/deviceSafety.ts', async importOriginal => ({
  ...await importOriginal<typeof import('../src/live/deviceSafety.ts')>(), openDeviceSafety: vi.fn(),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

const point = { x: 1, y: 2, z: 3, units: 'mm', g92: false, ageMs: 10 };
function snapshot(epoch = 1, base = 'IDLE_HOMED', feed = 0) {
  return {
    kind: 'snapshot', jobs: true, lag: { amberMs: 100, redMs: 500 },
    snapshot: {
      epoch, base, live: { feed }, overlays: [] as string[], classification: { mode: 'full', dialectId: 'tinyg-440' },
      identity: { id: 'board' }, rxm: { memoryKnown: true, restore: 1, pending: true },
      positionCount: {} as { inhibited?: string[] },
    },
    dro: { marker: point as typeof point | null, axes: [{ axis: 'a', machine: 30 }], machineSource: { ageMs: 10 } },
  };
}

function observers(events: string[]) {
  vi.spyOn(LiveReadout.prototype, 'onSnapshot').mockImplementation(() => { events.push('readout'); });
  vi.spyOn(SettingsBackup.prototype, 'onSnapshot').mockImplementation(() => { events.push('backup'); });
  vi.spyOn(SettingsApplier.prototype, 'onSnapshot').mockImplementation(() => { events.push('apply'); });
  vi.spyOn(ConsoleReader.prototype, 'onSnapshot').mockImplementation(() => { events.push('console'); });
  vi.spyOn(AlarmTone.prototype, 'sync').mockImplementation(() => { events.push('alarm'); });
  const phase = vi.spyOn(LiveReadout.prototype, 'phase', 'get').mockReturnValue({ kind: 'idle' });
  const settings = { xam: 1, yam: 1, zam: 1, aam: 2, bam: 0, cam: 0 };
  vi.spyOn(LiveReadout.prototype, 'settings', 'get').mockReturnValue(settings);
  return { settings, phase: (value: ReadoutPhase) => phase.mockReturnValue(value) };
}

function harness(withWorker = true) {
  vi.useFakeTimers();
  vi.stubGlobal('document', { addEventListener: vi.fn() });
  vi.stubGlobal('addEventListener', vi.fn());
  const port = { onmessage: (_event: { data: unknown }) => { throw new Error('no subscription'); } };
  vi.stubGlobal('MessageChannel', class { port1 = port; port2 = {}; });
  const events: string[] = [];
  const store = memoryDeviceSafety({ 'rxm/board': { from: 0, pending: true } });
  vi.spyOn(store, 'get');
  vi.spyOn(store, 'set');
  vi.mocked(openDeviceSafety).mockResolvedValue(store);
  vi.mocked(callMachineWorker).mockResolvedValue({ ok: true } as Awaited<ReturnType<typeof callMachineWorker>>);
  const postMessage = vi.fn();
  const onSnapshot = vi.fn(() => { events.push('hub'); });
  const hub = { actions: {}, onSnapshot, onBackups: vi.fn(), view: () => ({}) };
  vi.mocked(mountFirmware).mockResolvedValue(hub as unknown as FirmwareHub);
  let view!: LiveView;
  let marker: LiveMarkerView | null = null;
  const actions = { value: null as LiveActions | null };
  const options = {
    channel: { kind: 'bench', benchIdentity: null }, appSha: 'test', previousSession: { value: false },
    model: { actions, live: { set value(v: LiveView) { view = v; events.push('publish'); }, peek: () => view } },
    worker: withWorker ? { postMessage } : null,
    marker: { set value(v: LiveMarkerView | null) { marker = v; events.push('marker'); } },
    stopControls: { setLive: vi.fn(), setSnapshot: () => events.push('stop') },
  } as unknown as MountOptions;
  return {
    ...observers(events), store, events, actions, postMessage, hub, previousSession: options.previousSession,
    mount: () => mountLiveEntry(options), emit: (data: unknown) => port.onmessage({ data }),
    view: () => view, marker: () => marker,
  };
}

it('waits for firmware before subscribing and exposing actions, then forwards backup posts separately', async () => {
  const h = harness();
  let ready!: (hub: FirmwareHub) => void;
  let started!: () => void;
  const waiting = new Promise<FirmwareHub>(resolve => { ready = resolve; });
  const opening = new Promise<void>(resolve => { started = resolve; });
  vi.mocked(mountFirmware).mockImplementation(() => { started(); return waiting; });
  const mounting = h.mount();
  await opening;
  expect(h.postMessage).not.toHaveBeenCalled();
  expect(h.actions.value).toBeNull();
  ready(h.hub as unknown as FirmwareHub);
  await mounting;
  expect(h.postMessage.mock.calls).toEqual([[{ kind: 'pagePulse', epoch: 0, sequence: 1, visible: true }, []], [{ v: RPC_VERSION, kind: 'subscribe' }, [{}]]]);
  expect(h.actions.value?.firmware).toBe(h.hub.actions);
  h.emit({ kind: 'flashBackups' });
  expect(h.hub.onBackups).toHaveBeenCalledExactlyOnceWith({ kind: 'flashBackups' });
  expect(h.hub.onSnapshot).not.toHaveBeenCalled();
});

it('preserves the snapshot fan-out and counts completed readout transitions once', async () => {
  const h = harness();
  await h.mount();
  h.events.length = 0;
  for (const kind of ['idle', 'reading', 'recorded', 'recorded', 'reading', 'recorded'] as const) {
    h.phase({ kind, hash: 'test' } as ReadoutPhase);
    h.emit(snapshot());
  }
  const order = ['readout', 'backup', 'apply', 'console', 'marker', 'alarm', 'stop', 'hub', 'publish'];
  expect(h.events).toEqual(Array(6).fill(order).flat());
  expect(h.hub.onSnapshot.mock.calls.map(args => args.slice(1))).toEqual([
    [false, 0], [false, 0], [true, 1], [true, 1], [false, 1], [true, 2],
  ]);
});

it('keeps changed samples immediately, duplicates at one second, and the inclusive last minute per epoch', async () => {
  const h = harness();
  await h.mount();
  h.emit(snapshot());
  vi.advanceTimersByTime(999);
  h.emit(snapshot());
  expect(h.view().samples).toEqual([{ t: 0, feed: 0, line: null, vel: null, qr: null, stat: null }]);
  vi.advanceTimersByTime(1);
  h.emit(snapshot());
  h.emit(snapshot(1, 'IDLE_HOMED', 2));
  vi.advanceTimersByTime(59_000);
  h.emit(snapshot());
  expect(h.view().samples.map(x => x.t)).toEqual([0, 1000, 1000, 60_000]);
  vi.advanceTimersByTime(1);
  h.emit(snapshot(1, 'IDLE_HOMED', 3));
  expect(h.view().samples.map(x => x.t)).toEqual([1000, 1000, 60_000, 60_001]);
  h.emit(snapshot(1, 'NOT_CONNECTED', 4));
  expect(h.view().samples).toHaveLength(4);
  h.emit(snapshot(2, 'NOT_CONNECTED'));
  expect(h.view().samples).toEqual([]);
  h.emit(snapshot(2));
  expect(h.view().samples).toHaveLength(1);
});

it('ages the preview marker on 250 ms ticks and clears it when unavailable', async () => {
  const h = harness();
  await h.mount();
  h.emit(snapshot());
  expect(h.marker()).toEqual({ ...point, lag: 'fresh' });
  vi.advanceTimersByTime(250);
  expect(h.marker()).toEqual({ ...point, ageMs: 260, lag: 'amber' });
  vi.advanceTimersByTime(250);
  expect(h.marker()?.lag).toBe('red');
  const stale = snapshot();
  stale.snapshot.overlays.push('STALE');
  h.emit(stale);
  expect(h.marker()?.lag).toBe('red');
  expect(h.view().staleSince).toBe(Date.now());
  const missing = snapshot();
  missing.dro.marker = null;
  h.emit(missing);
  expect(h.marker()).toBeNull();
  expect(h.view().staleSince).toBeNull();
});

it('shows the inhibited axes that the session remembers, and reads and writes the line mode on a new link epoch', async () => {
  const h = harness();
  await h.mount();
  const early = snapshot();
  early.snapshot.rxm.memoryKnown = false;
  h.emit(early);
  expect(h.store.set).not.toHaveBeenCalled();
  expect(h.view().axisModes).toMatchObject({ facts: [{ code: 'inhibited-away-from-zero' }] });
  h.settings.aam = 1;
  const left = (epoch: number) => {
    const message = snapshot(epoch);
    message.snapshot.positionCount = { inhibited: ['a'] };
    return message;
  };
  h.emit(left(1));
  h.emit(left(1));
  expect(h.view().axisModes).toMatchObject({ facts: [{ code: 'left-inhibited-this-session' }] });
  expect(h.store.set).toHaveBeenCalledExactlyOnceWith('rxm/board', { from: 1, pending: true });
  // A new connection does not count the motor's steps again: the page says so as long as the session does.
  h.emit(left(2));
  await Promise.resolve();
  expect(h.view().axisModes).toMatchObject({ facts: [{ code: 'left-inhibited-this-session' }] });
  h.emit(snapshot(2));
  expect(h.view().axisModes).toMatchObject({ kind: 'facts', facts: [] });
  expect(h.store.set).toHaveBeenCalledTimes(2);
  expect(vi.mocked(h.store.get).mock.calls.filter(([key]) => key === 'rxm/board')).toHaveLength(2);
  expect(vi.mocked(callMachineWorker).mock.calls.map(([, request]) => request)).toEqual([
    { v: RPC_VERSION, kind: 'job', command: { op: 'lineModeMemory', epoch: 1, remembered: 0 } },
    { v: RPC_VERSION, kind: 'job', command: { op: 'lineModeMemory', epoch: 2, remembered: 1 } },
  ]);
});

it('keeps firmware actions absent without a worker and returns the original refusal text', async () => {
  const h = harness(false);
  await h.mount();
  expect(h.actions.value).not.toHaveProperty('firmware');
  const deps = vi.mocked(mountFirmware).mock.calls[0]![0];
  const reason = 'The machine worker is not running in this browser.';
  expect(await deps.read(['xam'])).toEqual({ ok: false, message: reason });
  expect(await deps.flash({ op: 'cancel' })).toBe(reason);
  expect(await h.actions.value!.motion!({ op: 'jogRelease' })).toBe(reason);
  expect(callMachineWorker).not.toHaveBeenCalled();
});

it('retains motion and flash payloads and distinguishes no reply from a worker refusal', async () => {
  const h = harness();
  await h.mount();
  const deps = vi.mocked(mountFirmware).mock.calls[0]![0];
  vi.mocked(callMachineWorker).mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
  expect(await deps.flash({ op: 'cancel' })).toBe('The machine worker did not answer.');
  expect(await h.actions.value!.motion!({ op: 'jogRelease' })).toBe('The machine worker did not answer.');
  vi.mocked(callMachineWorker).mockResolvedValueOnce({ ok: false, message: 'Refused' } as Awaited<ReturnType<typeof callMachineWorker>>);
  expect(await h.actions.value!.motion!({ op: 'jogRelease' })).toBe('Refused');
  expect(vi.mocked(callMachineWorker).mock.calls.map(([, request]) => request)).toEqual([
    { v: RPC_VERSION, kind: 'flash', command: { op: 'cancel' } },
    { v: RPC_VERSION, kind: 'motion', command: { op: 'jogRelease' } },
    { v: RPC_VERSION, kind: 'motion', command: { op: 'jogRelease' } },
  ]);
});

it.each([true, false])('Disconnect acknowledges a lost link without clearing the live marker (allowed %s)', async ok => {
  const h = harness();
  await h.mount();
  await h.store.set('liveSession', { since: '2026-12-28' });
  const lost = snapshot(1, 'RUNNING');
  lost.snapshot.overlays.push('LOST');
  h.emit(lost);
  await vi.advanceTimersByTimeAsync(0);
  vi.mocked(callMachineWorker).mockClear().mockResolvedValueOnce({ ok, message: 'busy' } as Awaited<ReturnType<typeof callMachineWorker>>);
  h.actions.value!.disconnect();
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.mocked(callMachineWorker).mock.calls.map(call => call[1])).toEqual([
    { v: RPC_VERSION, kind: 'intent', intent: 'acknowledgeLost' },
  ]);
  expect(h.view().disconnectRefused).toBe(ok ? null : 'Disconnect failed: busy');
  expect(await h.store.get('liveSession')).toEqual({ since: '2026-12-28' });
});

it('still subscribes when firmware startup fails and clears a disconnect refusal on NOT_CONNECTED', async () => {
  const h = harness();
  vi.mocked(mountFirmware).mockRejectedValueOnce(new Error('unavailable'));
  await h.mount();
  expect(h.actions.value).not.toHaveProperty('firmware');
  vi.mocked(callMachineWorker).mockResolvedValueOnce({ ok: false, message: 'busy' } as Awaited<ReturnType<typeof callMachineWorker>>);
  h.actions.value!.disconnect();
  await vi.advanceTimersByTimeAsync(0);
  expect(h.view().disconnectRefused).toBe('Disconnect failed: busy');
  h.emit(snapshot(2, 'NOT_CONNECTED'));
  expect(h.view().disconnectRefused).toBeNull();
});

it('drops "Disconnecting now would leave the machine running" when the job it names is over (bench 201, P1-4)', async () => {
  const h = harness();
  await h.mount();
  h.emit(snapshot(1, 'RUNNING'));
  vi.mocked(callMachineWorker).mockResolvedValueOnce({ ok: false, message: 'denied', decision: { allowed: false, reason: 'Disconnecting now would leave the machine running what it has queued.', remedy: 'Use Stop job.' } } as unknown as Awaited<ReturnType<typeof callMachineWorker>>);
  h.actions.value!.disconnect();
  await vi.advanceTimersByTimeAsync(0);
  expect(h.view().disconnectRefused).toContain('Disconnecting now would leave');
  for (const base of ['RUNNING', 'STOPPING_JOB']) {
    h.emit(snapshot(1, base));
    expect(h.view().disconnectRefused).toContain('Disconnecting now would leave');
  }
  h.emit(snapshot(1, 'IDLE_HOMED'));
  expect(h.view().disconnectRefused).toBeNull();
});

it.each(['orphaned motion', 'motion not judged yet'])('preserves the unclean-session marker while disconnecting to recheck %s', async state => {
  const h = harness();
  await h.mount();
  await h.store.set('liveSession', { since: 'cut' });
  const orphan = snapshot(3, 'CONNECTED_UNKNOWN');
  if (state === 'orphaned motion') orphan.snapshot.overlays.push('ORPHANED_MOTION');
  else Object.assign(orphan.snapshot, { motionUnjudged: true });
  h.emit(orphan);
  await vi.advanceTimersByTimeAsync(0);
  vi.mocked(callMachineWorker).mockClear().mockResolvedValueOnce({ ok: true } as Awaited<ReturnType<typeof callMachineWorker>>);
  h.actions.value!.disconnect();
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.mocked(callMachineWorker).mock.calls.map(call => call[1])).toEqual([{ v: RPC_VERSION, kind: 'close' }]);
  expect(await h.store.get('liveSession')).toEqual({ since: 'cut' });
  expect(h.previousSession.value).toBe(true);
});

/** Connects through the mounted page and returns what the worker is told about the sessions before. */
async function opened(entry: LiveEntry) {
  vi.mocked(callMachineWorker).mockClear().mockResolvedValue({ ok: true, kind: 'prepare', preparation: 1 } as unknown as Awaited<ReturnType<typeof callMachineWorker>>);
  const { deps } = entry as unknown as { deps: LiveEntryDeps };
  expect(await deps.open({ kind: 'usb' } as unknown as PortChoice, async () => true)).toEqual({ ok: true });
  const { previousSessionEnded, previousBoards } = vi.mocked(callMachineWorker).mock.calls.at(-1)![1] as Extract<MachineRequest, { kind: 'open' }>;
  return { previousSessionEnded, previousBoards };
}

it.each(['reload', 'discard', 'lost here', 'left moving here'])('only a reload names the boards of the sessions before: %s', async how => {
  const h = harness();
  if (how === 'discard') vi.stubGlobal('document', { addEventListener: vi.fn(), wasDiscarded: true });
  await h.store.set('liveSession:1', { since: 'cut', id: 'board' });
  const entry = await h.mount();
  const overlay = { 'lost here': 'LOST', 'left moving here': 'ORPHANED_MOTION' }[how];
  if (overlay) {
    const last = snapshot(3, 'CONNECTED_UNKNOWN');
    last.snapshot.overlays.push(overlay);
    h.emit(last);
    h.actions.value!.disconnect();
    await vi.advanceTimersByTimeAsync(0);
    h.emit(snapshot(3, 'NOT_CONNECTED'));
  }
  expect(await opened(entry)).toEqual({ previousSessionEnded: true, previousBoards: how === 'reload' ? ['board'] : undefined });
  expect(!!h.view().notReloaded || !!h.view().lostHere).toBe(how !== 'reload');
  if (how !== 'left moving here') return;
  // Another tab's idle machine says nothing about the session left here.
  h.emit({ ...snapshot(4), observer: true });
  expect(h.view().notReloaded).toBe(true);
  h.emit(snapshot(4));
  expect(h.view().notReloaded).toBeUndefined();
});

it('keeps only display history from this tab across link loss, with fresh board identity required', async () => {
  const h = harness();
  await h.mount();
  const job = { id: 1, hash: 'test', phase: 'running', startedAt: 1, sent: 40, total: 83, executing: { n: 10, line: 12 }, sentThrough: 38 };
  const running = snapshot(1, 'RUNNING');
  h.emit({ ...running, snapshot: { ...running.snapshot, job } });
  h.emit({ ...running, snapshot: { ...running.snapshot, overlays: ['LOST'], job: { ...job, phase: 'failed', lastWrittenN: 36 } } });
  h.emit(snapshot(1, 'NOT_CONNECTED'));
  const again = snapshot(2, 'CONNECTED_UNKNOWN');
  again.snapshot.overlays.push('ORPHANED_MOTION');
  h.emit(again);
  expect(h.view().lostJob).toEqual({ boardId: 'board', reported: 10, sent: 36, total: 83 });
  h.emit({ ...again, snapshot: { ...again.snapshot, identity: { id: 'different' } } });
  expect(h.view().lostJob).toBeUndefined();
});

it.each([true, false])('Reconnect waits for LOST acknowledgement and preserves unknown position (allowed %s)', async ok => {
  const h = harness();
  await h.mount();
  const begin = vi.spyOn(LiveEntry.prototype, 'begin').mockResolvedValue();
  vi.spyOn(AlarmTone.prototype, 'unlock').mockImplementation(() => {});
  const lost = snapshot(1, 'RUNNING');
  lost.snapshot.overlays.push('LOST');
  h.emit(lost);
  await vi.advanceTimersByTimeAsync(0);
  let finish!: () => void;
  vi.mocked(callMachineWorker).mockClear().mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ ok, message: 'busy' } as Awaited<ReturnType<typeof callMachineWorker>>);
  }));
  h.actions.value!.reconnectLost!();
  h.actions.value!.reconnectLost!();
  expect(begin).not.toHaveBeenCalled();
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.mocked(callMachineWorker).mock.calls.map(call => call[1])).toEqual([
    { v: RPC_VERSION, kind: 'intent', intent: 'acknowledgeLost' },
  ]);
  expect(begin).toHaveBeenCalledTimes(ok ? 1 : 0);
  if (ok) expect(h.previousSession.value).toBe(true);
  else expect(h.view().disconnectRefused).toContain('busy');
});

it.each(['still in the other tab', 'taken over by this tab'])('a loss seen in another tab is not this page\'s loss: %s', async where => {
  const h = harness();
  await h.mount();
  const elsewhere = (epoch: number, base: string, overlay: string) => {
    const m = snapshot(epoch, base);
    m.snapshot.overlays.push(overlay);
    return { ...m, observer: true };
  };
  h.emit(elsewhere(1, 'IDLE_HOMED', 'LOST'));
  expect(h.view().lostHere).toBeUndefined();
  const { observer, ...unknown } = elsewhere(2, 'CONNECTED_UNKNOWN', 'UNKNOWN');
  h.emit(where.startsWith('still') ? { ...unknown, observer } : unknown);
  expect(h.view().lostHere).toBeUndefined();
});

it('retains a same-page loss only until the question clears', async () => {
  const h = harness();
  await h.mount();
  expect(h.view().lostHere).toBeUndefined();
  const lost = snapshot();
  lost.snapshot.overlays.push('LOST');
  h.emit(lost);
  h.emit(snapshot(1, 'NOT_CONNECTED'));
  h.emit(snapshot(2, 'IDENTIFYING'));
  const unknown = snapshot(2, 'CONNECTED_UNKNOWN');
  unknown.snapshot.overlays.push('UNKNOWN');
  h.emit(unknown);
  expect(h.view().lostHere).toBe(true);
  h.emit(snapshot(2));
  expect(h.view().lostHere).toBeUndefined();
});

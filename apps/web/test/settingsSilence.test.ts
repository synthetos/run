/**
 * The workspace page when the board stops answering during a settings write: nothing of ours may reach a board that may
 * be in the start window of its boot program, neither the read after the write nor what a press on Apply starts.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { memoryDeviceSafety, openDeviceSafety } from '../src/live/deviceSafety.ts';
import { mountFirmware, type FirmwareHub } from '../src/live/firmwareHub.ts';
import { mountLiveEntry, type MountOptions } from '../src/live/mount.ts';
import { callMachineWorker } from '../src/machine-worker/client.ts';
import type { LiveActions, LiveView } from '../src/workspace/model.ts';
import { RECONNECT, SETTINGS_READ, silentBoard, twoChanges, type AtWrite } from './silentBoardRig.ts';

vi.mock('../src/machine-worker/client.ts', () => ({ callMachineWorker: vi.fn() }));
vi.mock('../src/live/transcriptDownload.ts', () => ({ downloadTranscript: vi.fn() }));
vi.mock('../src/live/firmwareHub.ts', () => ({ mountFirmware: vi.fn() }));
vi.mock('../src/live/deviceSafety.ts', async original => ({
  ...await original<typeof import('../src/live/deviceSafety.ts')>(), openDeviceSafety: vi.fn(),
}));

const port = { onmessage: (_event: { data: unknown }) => { throw new Error('no subscription'); } };

beforeEach(() => {
  vi.stubGlobal('document', { addEventListener: vi.fn() });
  vi.stubGlobal('addEventListener', vi.fn());
  vi.stubGlobal('indexedDB', {});
  vi.stubGlobal('setInterval', vi.fn());
  vi.stubGlobal('MessageChannel', vi.fn(function channel() { return { port1: port, port2: {} }; }));
  vi.mocked(openDeviceSafety).mockResolvedValue(memoryDeviceSafety());
  vi.mocked(mountFirmware).mockResolvedValue({ actions: {}, onSnapshot: vi.fn(), onBackups: vi.fn(), record: vi.fn(async () => undefined), view: () => ({}) } as unknown as FirmwareHub);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/** The workspace on a connected board, with Apply pressed and the write of yvm on its way. */
async function rig(how: AtWrite) {
  const h = silentBoard(how);
  vi.mocked(callMachineWorker).mockImplementation(((_worker: unknown, request: Parameters<typeof h.answer>[0]) => h.answer(request)) as never);
  let view = null as LiveView | null;
  const actions = { value: null as LiveActions | null };
  await mountLiveEntry({
    channel: { kind: 'bench', benchIdentity: null }, appSha: 'test', previousSession: { value: false }, worker: { postMessage: vi.fn() },
    model: { actions, live: { set value(next: LiveView) { view = next; }, peek: () => view } }, marker: { value: null },
    stopControls: { setLive: vi.fn(), setSnapshot: vi.fn() },
  } as unknown as MountOptions);
  const dro = { marker: null, axes: [], machineSource: { ageMs: null } };
  h.session.subscribe(() => port.onmessage({ data: { kind: 'snapshot', jobs: true, lag: { amberMs: 100, redMs: 500 }, flash: null, postFlash: null, dro, snapshot: h.session.snapshot } }));
  const settings = () => view?.readout.settings ?? {};
  await h.connect();
  await vi.waitFor(() => expect(settings()).toMatchObject({ xvm: 800, yvm: 800 }));
  const apply = (): void => actions.value?.applySettings(twoChanges(settings()));
  apply();
  expect(await h.untilWritten(), JSON.stringify(view?.apply)).toBe(true);
  return { ...h, settings, apply, applied: () => view?.apply };
}
const STOPPED = { kind: 'failed', message: expect.stringContaining('The board did not answer the write in time') };

it('sends nothing to a board that reset at the write, and reads it on the new connection', async () => {
  const { board, session, after, run, connect, settings, applied } = await rig('reset');
  await run(4500);
  expect(board.state).toBe('bootloader');
  expect(applied()).toMatchObject(STOPPED);
  expect(after).toEqual([]);
  await run(5500);
  expect(session.snapshot.overlays).toContain('FAULT');
  expect(after).toEqual([]);
  await session.disconnect();
  await connect();
  expect(after.filter(x => x.state !== 'app')).toEqual([]);
  await vi.waitFor(() => expect(settings()).toMatchObject({ xvm: 1000, yvm: 800 }));
});

it('a press on Apply while the board is silent sends nothing, and the read after the write still comes later', async () => {
  const { after, run, settings, apply, applied } = await rig('lost');
  await run(3000);
  expect(applied()).toMatchObject(STOPPED);
  apply();
  await run(1500);
  expect(after).toEqual([]);
  expect(applied()).toMatchObject({ kind: 'failed', steps: [], message: expect.stringContaining(RECONNECT) });
  await run(25_000);
  await vi.waitFor(() => expect(settings()).toMatchObject({ xvm: 1000, yvm: 800 }));
  expect(after.filter(x => x.text === SETTINGS_READ)).toHaveLength(1);
});

it('a read asked for while the board is silent waits for its next answer', async () => {
  const { after, run, settings } = await rig('lost');
  await run(3000);
  vi.mocked(mountFirmware).mock.calls[0]?.[0].reread();
  await run(1500);
  expect(after).toEqual([]);
  await run(25_000);
  await vi.waitFor(() => expect(settings()).toMatchObject({ xvm: 1000, yvm: 800 }));
  expect(after.filter(x => x.text === SETTINGS_READ)).toHaveLength(1);
});

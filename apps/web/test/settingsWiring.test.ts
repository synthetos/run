/**
 * What the two pages hand on: the outcome of a settings write goes to the read after it, so the settings just written
 * are the reference and no difference is announced (CF-4), and the update page keeps the session that finished (UPL-6).
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { memoryDeviceSafety, openDeviceSafety } from '../src/live/deviceSafety.ts';
import { mountFirmware, type FirmwareHub } from '../src/live/firmwareHub.ts';
import { mountLiveEntry, type MountOptions } from '../src/live/mount.ts';
import { LiveReadout } from '../src/live/readout.ts';
import { SettingsApplier, type ApplyDeps, type ApplyState } from '../src/live/settingsApply.ts';
import { UpdateController } from '../src/update/controller.ts';

const applier = vi.hoisted(() => ({ deps: null as unknown }));
vi.mock('../src/live/settingsApply.ts', async original => ({
  ...await original<typeof import('../src/live/settingsApply.ts')>(),
  SettingsApplier: class { constructor(deps: unknown) { applier.deps = deps; } onSnapshot() {} apply() {} },
}));
vi.mock('../src/live/firmwareHub.ts', () => ({ mountFirmware: vi.fn() }));
vi.mock('../src/live/deviceSafety.ts', async original => ({
  ...await original<typeof import('../src/live/deviceSafety.ts')>(), openDeviceSafety: vi.fn(),
}));

const STEPS = [{ key: 'xvm', from: 1, to: 2, status: 'verified' }, { key: 'yvm', from: 1, to: 2, status: 'failed' }];
const DONE = { kind: 'done', mode: 'apply', revert: {}, steps: STEPS, backupName: 'b.json' } as unknown as ApplyState;
const port = { onmessage: (_event: { data: unknown }) => { throw new Error('no subscription'); } };

beforeEach(() => {
  vi.stubGlobal('document', { addEventListener: vi.fn() });
  vi.stubGlobal('addEventListener', vi.fn());
  vi.stubGlobal('indexedDB', {});
  vi.stubGlobal('MessageChannel', vi.fn(function channel() { return { port1: port, port2: {} }; }));
  vi.mocked(openDeviceSafety).mockResolvedValue(memoryDeviceSafety());
  vi.mocked(mountFirmware).mockResolvedValue({ actions: {}, onSnapshot: vi.fn(), onBackups: vi.fn(), view: () => ({}) } as unknown as FirmwareHub);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function updatePage(): Promise<UpdateController> {
  const page = new UpdateController({ postMessage: vi.fn() } as unknown as Worker);
  await page.init();
  return page;
}

it('the workspace: the read after a settings write knows which writes were verified', async () => {
  const reread = vi.spyOn(LiveReadout.prototype, 'reread').mockImplementation(() => {});
  await mountLiveEntry({
    channel: { kind: 'bench', benchIdentity: null }, appSha: 'test', previousSession: { value: false }, worker: null,
    model: { actions: { value: null }, live: { value: null, peek: () => null } }, marker: { value: null },
    stopControls: { setLive: vi.fn(), setSnapshot: vi.fn() },
  } as unknown as MountOptions);
  const { onChange } = applier.deps as ApplyDeps;
  onChange(DONE);
  expect(reread).toHaveBeenCalledExactlyOnceWith(STEPS);
});

it('the update page: the read after a restore knows which writes were verified', async () => {
  const reread = vi.spyOn(LiveReadout.prototype, 'reread').mockImplementation(() => {});
  const page = await updatePage();
  vi.spyOn(SettingsApplier.prototype, 'apply').mockResolvedValue(DONE);
  await page.applyRestore();
  expect(reread).toHaveBeenCalledExactlyOnceWith(STEPS);
});

it('the update page: Done belongs to the session that saw the board\'s check close', async () => {
  const page = await updatePage();
  const post = (epoch: number, phase: string) => port.onmessage({ data: {
    kind: 'snapshot', flash: null, postFlash: { boardId: 'A', phase, verified: phase === 'clear' },
    snapshot: { epoch, base: 'IDLE_HOMED', identity: { id: 'A' }, overlays: [], values: {}, classification: null },
  } } as never);
  post(3, 'awaitingRead');
  expect(page.state.value.doneEpoch).toBeNull();
  post(3, 'clear');
  expect(page.state.value.doneEpoch).toBe(3);
  post(4, 'clear');
  expect(page.state.value.doneEpoch).toBe(3);
});

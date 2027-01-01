/**
 * The update page when the board stops answering during a settings restore: the real session on a simulated board with
 * its boot program. Nothing may reach a board that may be in its start window, so the settings are read again only
 * after the board has answered again, and a board that restarted is read by the next connection.
 */
import type { VNode } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FirmwareSession } from '@synthetos/machine';
import { PHASE_1_SETTINGS_RELEASE } from '@synthetos/safety';
import { planSettingsWrite } from '@synthetos/schema';
import { FlashableBoard, SimEndpoint, VirtualClock } from '@synthetos/testkit';
import { EN_APPROVED } from '../../../packages/machine/test/jobHarness.ts';
import { flush, microtasks, PORT, SimTransport, simSource } from '../../../packages/machine/test/simTransport.ts';
import { memoryDeviceSafety, openDeviceSafety } from '../src/live/deviceSafety.ts';
import { mountFirmware, type FirmwareHub } from '../src/live/firmwareHub.ts';
import type { MachineRequest, SnapshotMessage } from '../src/machine-worker/rpc.ts';
import { UpdateController } from '../src/update/controller.ts';
import { restoreStep } from '../src/update/RestoreSteps.ts';
import { updateView } from '../src/update/updateView.ts';

vi.mock('../src/live/firmwareHub.ts', () => ({ mountFirmware: vi.fn() }));
vi.mock('../src/live/deviceSafety.ts', async original => ({
  ...await original<typeof import('../src/live/deviceSafety.ts')>(), openDeviceSafety: vi.fn(),
}));

const hub = { actions: {}, onSnapshot: vi.fn(), onBackups: vi.fn(), record: vi.fn(async () => undefined), view: () => ({}) };
const port = { onmessage: (_event: { data: unknown }) => { throw new Error('no subscription'); } };

beforeEach(() => {
  vi.stubGlobal('indexedDB', {});
  vi.stubGlobal('MessageChannel', vi.fn(function channel() { return { port1: port, port2: {} }; }));
  vi.mocked(openDeviceSafety).mockResolvedValue(memoryDeviceSafety());
  vi.mocked(mountFirmware).mockResolvedValue(hub as unknown as FirmwareHub);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

type AtWrite = 'reset' | 'lost' | 'dead';

/** The page on a connected board. What happens to the board at the write of yvm is `how`. */
async function rig(how: AtWrite) {
  const clock = new VirtualClock();
  const board = new FlashableBoard({ id: 'SIM-A' });
  const endpoint = new SimEndpoint({ clock, device: board });
  /** Lines since the write, with the board's state when they arrived. */
  const after: { at: number; state: string; text: string }[] = [];
  let wroteAt = -1;
  let line = '';
  let held: [number, boolean][] = [];
  const receive = board.receive.bind(board);
  board.receive = (byte, overrun) => {
    line += String.fromCharCode(byte);
    held.push([byte, overrun]);
    if (byte !== 10) return;
    const [text, bytes] = [line.trim(), held];
    line = '';
    held = [];
    if (wroteAt >= 0) after.push({ at: clock.now() - wroteAt, state: board.state, text });
    if (wroteAt < 0 && /"yvm":\d/.test(text)) {
      wroteAt = clock.now();
      if (how === 'reset') board.resetBoard();
      if (how !== 'lost') return;
    } else if (wroteAt < 0 || how !== 'dead') for (const [b, o] of bytes) receive(b, o);
  };
  const session = new FirmwareSession({ source: simSource(() => new SimTransport(endpoint)), clock, manifest: EN_APPROVED, release: PHASE_1_SETTINGS_RELEASE });
  const page = new UpdateController({ postMessage: vi.fn() } as unknown as Worker);
  vi.spyOn(page, 'call').mockImplementation((async (request: MachineRequest) => {
    if (request.kind === 'settingWrite') {
      const decision = session.writeSetting(request.key, request.value);
      return decision.allowed ? { ok: true, kind: 'settingWrite', id: session.snapshot.settingWrite?.id } : { ok: false, message: decision.reason };
    }
    if (request.kind !== 'read') throw new Error(request.kind);
    const decision = session.read(request.tokens);
    return decision.allowed ? { ok: true } : { ok: false, message: decision.reason };
  }) as unknown as UpdateController['call']);
  await page.init();
  session.subscribe(() => port.onmessage({ data: { kind: 'snapshot', flash: null, postFlash: null, snapshot: session.snapshot } as unknown as SnapshotMessage }));
  const run = async (ms: number): Promise<void> => {
    const target = clock.now() + ms;
    await flush();
    for (let next = clock.nextAt(); next !== undefined && next <= target; next = clock.nextAt()) {
      clock.advanceTo(next);
      await microtasks();
    }
    clock.advanceTo(target);
    await flush();
  };
  void session.connect(PORT);
  await run(8000);
  await vi.waitFor(() => expect(page.settings).toMatchObject({ xvm: 800, yvm: 800 }));
  const plan = planSettingsWrite('tinyg-en', [{ key: 'xvm', value: 1000 }, { key: 'yvm', value: 1000 }], page.settings);
  if (!plan.ok) throw new Error(JSON.stringify(plan.refused));
  page.patch({ changes: plan.changes });
  void page.applyRestore();
  for (let i = 0; i < 400 && wroteAt < 0; i++) await run(50);
  expect(wroteAt, JSON.stringify(page.state.value.apply)).toBeGreaterThan(0);
  return { page, board, session, after, run };
}
const STOPPED = { kind: 'failed', message: expect.stringContaining('The board did not answer the write in time') };

const SETTINGS_READ = '{"sys":null}';
const RECONNECT = "Reconnect and check the board's settings.";

/** The alert on the page's restore card. */
function alert(page: UpdateController): string {
  const message = page.state.value.message as SnapshotMessage;
  const postFlash = { boardId: 'SIM-A', phase: 'restoreRequired', differences: [], inputs: [], switchesChanged: false, baselineKeys: 1 } as const;
  const out = renderToString(restoreStep(updateView(page, { ...page.state.value, hub: null, message: { ...message, postFlash } })) as VNode);
  return /role="alert">([^<]*)/.exec(out)?.[1] ?? '';
}

it('sends nothing to a board that reset at the write, asks to reconnect, and reads it on the new connection', async () => {
  const { page, board, session, after, run } = await rig('reset');
  await run(4500);
  expect(board.state).toBe('bootloader');
  expect(after).toEqual([]);
  expect(page.state.value.apply).toMatchObject(STOPPED);
  expect(alert(page)).toContain(RECONNECT);

  // Its banner says it restarted. The firmware is still starting then, and only a new connection can write again.
  await run(5500);
  expect(board.state).toBe('app');
  expect(session.snapshot.overlays).toContain('FAULT');
  expect(after).toEqual([]);
  expect(page.state.value.apply).toMatchObject(STOPPED);
  expect(alert(page)).toContain(RECONNECT);

  await session.disconnect();
  void session.connect(PORT);
  await run(8000);
  expect(after.filter(x => x.state !== 'app')).toEqual([]);
  await vi.waitFor(() => expect(page.settings).toMatchObject({ xvm: 1000, yvm: 800 }));
});

it('reads a board that only lost the line again after its next answer', async () => {
  const { page, after, run } = await rig('lost');
  await run(4800);
  expect(page.state.value.apply).toMatchObject(STOPPED);
  expect(after).toEqual([]);
  await run(25_000);
  expect(after[0]?.text).not.toBe(SETTINGS_READ);
  await vi.waitFor(() => expect(page.settings).toMatchObject({ xvm: 1000, yvm: 800 }));
  expect(after.filter(x => x.text === SETTINGS_READ)).toHaveLength(1);
  expect(page.state.value.apply).toMatchObject(STOPPED);
  expect(alert(page)).not.toContain(RECONNECT);
});

it('never reads the settings of a board that stays silent, and keeps the first error', async () => {
  const { page, session, after, run } = await rig('dead');
  await run(40_000);
  expect(after.filter(x => x.text === SETTINGS_READ)).toEqual([]);
  expect(session.snapshot.overlays).toContain('STALE');
  expect(page.state.value.apply).toMatchObject(STOPPED);
  expect(alert(page)).toContain(RECONNECT);
  expect(page.settings).toMatchObject({ xvm: 800 });
});

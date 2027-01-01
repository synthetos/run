/**
 * The update page when the board stops answering during a settings restore: the real session on a simulated board with
 * its boot program. Nothing may reach a board that may be in its start window, so the settings are read again only
 * after the board has answered again, and a board that restarted is read by the next connection.
 */
import type { VNode } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { memoryDeviceSafety, openDeviceSafety } from '../src/live/deviceSafety.ts';
import { mountFirmware, type FirmwareHub } from '../src/live/firmwareHub.ts';
import type { SnapshotMessage } from '../src/machine-worker/rpc.ts';
import { UpdateController } from '../src/update/controller.ts';
import { restoreStep } from '../src/update/RestoreSteps.ts';
import { updateView } from '../src/update/updateView.ts';
import { RECONNECT, SETTINGS_READ, silentBoard, twoChanges, type AtWrite } from './silentBoardRig.ts';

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

/** The page on a connected board, with the restore confirmed and the write of yvm on its way. */
async function rig(how: AtWrite) {
  const h = silentBoard(how);
  const page = new UpdateController({ postMessage: vi.fn() } as unknown as Worker);
  vi.spyOn(page, 'call').mockImplementation(h.answer as unknown as UpdateController['call']);
  await page.init();
  h.session.subscribe(() => port.onmessage({ data: { kind: 'snapshot', flash: null, postFlash: null, snapshot: h.session.snapshot } as unknown as SnapshotMessage }));
  await h.connect();
  await vi.waitFor(() => expect(page.settings).toMatchObject({ xvm: 800, yvm: 800 }));
  const restore = (): void => {
    page.patch({ changes: twoChanges(page.settings) });
    void page.applyRestore();
  };
  restore();
  expect(await h.untilWritten(), JSON.stringify(page.state.value.apply)).toBe(true);
  return { ...h, page, restore };
}
const STOPPED = { kind: 'failed', message: expect.stringContaining('The board did not answer the write in time') };

/** The alert on the page's restore card. */
function alert(page: UpdateController): string {
  const message = page.state.value.message as SnapshotMessage;
  const postFlash = { boardId: 'SIM-A', phase: 'restoreRequired', differences: [], inputs: [], switchesChanged: false, baselineKeys: 1 } as const;
  const out = renderToString(restoreStep(updateView(page, { ...page.state.value, hub: null, message: { ...message, postFlash } })) as VNode);
  return /role="alert">([^<]*)/.exec(out)?.[1] ?? '';
}

it('sends nothing to a board that reset at the write, asks to reconnect, and reads it on the new connection', async () => {
  const { page, board, session, after, run, connect } = await rig('reset');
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
  await connect();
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

it('a restore confirmed while the board is silent sends nothing, and the read after the write still comes later', async () => {
  const { page, after, run, restore } = await rig('lost');
  await run(3000);
  restore();
  await run(1500);
  expect(after).toEqual([]);
  expect(page.state.value.apply).toMatchObject({ kind: 'failed', steps: [] });
  expect(alert(page).split(RECONNECT)).toHaveLength(2);
  await run(25_000);
  await vi.waitFor(() => expect(page.settings).toMatchObject({ xvm: 1000, yvm: 800 }));
  expect(after.filter(x => x.text === SETTINGS_READ)).toHaveLength(1);
});

it('a read asked for by the Restore press while the board is silent waits for its next answer', async () => {
  const { page, after, run } = await rig('lost');
  await run(3000);
  vi.mocked(mountFirmware).mock.calls[0]?.[0].reread();
  await run(1500);
  expect(after).toEqual([]);
  await run(25_000);
  await vi.waitFor(() => expect(page.settings).toMatchObject({ xvm: 1000, yvm: 800 }));
  expect(after.filter(x => x.text === SETTINGS_READ)).toHaveLength(1);
});

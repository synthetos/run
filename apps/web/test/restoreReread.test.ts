/**
 * The update page after a settings restore that stopped halfway: what was written is on the board, so the settings are
 * read again, compared with the backup again, and the rest can be restored without a new connection.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { planSettingsWrite, settingsReadGroups } from '@synthetos/schema';
import { memoryDeviceSafety, openDeviceSafety } from '../src/live/deviceSafety.ts';
import { mountFirmware, type FirmwareHub } from '../src/live/firmwareHub.ts';
import type { MachineRequest, SnapshotMessage } from '../src/machine-worker/rpc.ts';
import { UpdateController } from '../src/update/controller.ts';

vi.mock('../src/live/firmwareHub.ts', () => ({ mountFirmware: vi.fn() }));
vi.mock('../src/live/deviceSafety.ts', async original => ({
  ...await original<typeof import('../src/live/deviceSafety.ts')>(), openDeviceSafety: vi.fn(),
}));

const DIALECT = 'tinyg-en';
const GROUPS = settingsReadGroups(DIALECT);
const hub = { actions: {}, onSnapshot: vi.fn<FirmwareHub['onSnapshot']>(), onBackups: vi.fn(), record: vi.fn(async () => undefined), view: () => ({}) };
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

/** A board behind the worker's requests: every setting is 1. `refused` is answered with an error and not written. */
function fakeBoard() {
  const board: Record<string, number> = Object.fromEntries(GROUPS.flatMap(g => g.members.map(key => [key, 1])));
  const values: Record<string, unknown> = {};
  const state = { refused: '', write: null as null | Record<string, unknown> };
  let at = 0;
  const post = (): void => port.onmessage({ data: { kind: 'snapshot', flash: null, postFlash: null, snapshot: {
    epoch: 1, base: 'IDLE_UNHOMED', overlays: [], live: { unit: 1 }, classification: { dialectId: DIALECT, mode: 'full' },
    identity: { id: 'A', fb: 451 }, values: { ...values }, settingWrite: state.write,
  } } as unknown as SnapshotMessage });
  const answer = (token: string): void => {
    const group = GROUPS.find(g => g.token === token);
    const short = (key: string): string => token !== 'sys' && key.startsWith(token) ? key.slice(token.length) : key;
    const value = group === undefined ? board[token] ?? 1 : Object.fromEntries(group.members.map(key => [short(key), board[key]]));
    values[token] = { value, status: 0, at: ++at };
  };
  const call = async (request: MachineRequest): Promise<unknown> => {
    if (request.kind === 'read') request.tokens.forEach(answer);
    if (request.kind !== 'settingWrite') {
      queueMicrotask(post);
      return { ok: true };
    }
    const { key, value } = request;
    const id = Number(state.write?.['id'] ?? 0) + 1;
    const refused = key === state.refused;
    if (!refused) board[key] = value;
    answer(key);
    state.write = { id, key, phase: 'done', outcome: refused ? 'rejected' : 'verified', detail: refused ? 'the board refused it' : null };
    queueMicrotask(post);
    return { ok: true, kind: 'settingWrite', id };
  };
  return { board, state, post, call };
}

async function connected() {
  const fake = fakeBoard();
  const page = new UpdateController({ postMessage: vi.fn() } as unknown as Worker);
  vi.spyOn(page, 'call').mockImplementation(fake.call as unknown as UpdateController['call']);
  await page.init();
  fake.post();
  await vi.waitFor(() => expect(hub.onSnapshot.mock.lastCall?.[1]).toBe(true));
  return { ...fake, page };
}

/** Stages the backup's values for these settings, as the page's Restore does, and confirms them. */
async function restore(page: UpdateController, keys: readonly string[]) {
  const plan = planSettingsWrite(DIALECT, keys.map(key => ({ key, value: 2 })), page.settings);
  if (!plan.ok) throw new Error(JSON.stringify(plan.refused));
  page.patch({ changes: plan.changes });
  await page.applyRestore();
}

it('reads the board again, hands the new read to the comparison, and restores the rest', async () => {
  const { page, board, state } = await connected();
  const firstRead = hub.onSnapshot.mock.lastCall?.[2] as number;
  state.refused = 'yvm';
  await restore(page, ['xvm', 'yvm']);
  expect(page.state.value.apply).toMatchObject({ kind: 'failed', message: expect.stringContaining('1/2') });
  expect([board['xvm'], board['yvm']]).toEqual([2, 1]);

  await vi.waitFor(() => expect(page.settings).toMatchObject({ xvm: 2, yvm: 1 }));
  await vi.waitFor(() => expect(hub.onSnapshot.mock.lastCall?.[1]).toBe(true));
  expect(hub.onSnapshot.mock.lastCall?.[2]).toBeGreaterThan(firstRead);

  state.refused = '';
  await restore(page, ['xvm', 'yvm']);
  expect(page.state.value.apply).toMatchObject({ kind: 'done' });
  expect([board['xvm'], board['yvm']]).toEqual([2, 2]);
});

it('reads nothing again when no write was tried', async () => {
  const { page, board } = await connected();
  const plan = planSettingsWrite(DIALECT, [{ key: 'xvm', value: 2 }], page.settings);
  if (!plan.ok) throw new Error('refused');
  board['xvm'] = 3; // changed since the read: the backup before the write shows it
  page.patch({ changes: plan.changes });
  await page.applyRestore();
  expect(page.state.value.apply).toMatchObject({ kind: 'failed', steps: [] });
  expect(page.settings).toMatchObject({ xvm: 1 });
});

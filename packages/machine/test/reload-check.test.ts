/** The position check after a reload (SAFETY §4.6 "On load"): what the board's own homing state ends, and what it never ends. */
import { expect, it } from 'vitest';
import type { InterruptedRecords } from '../src/session/liveState.ts';
import { EN_APPROVED, JOBS_RELEASE } from './jobHarness.ts';
import { harness, type Harness } from './sessionHarness.ts';
import { PORT } from './simTransport.ts';

const A = 'SIM-EN-0001';
const B = 'SIM-EN-0002';
const SWITCHES = { __layout: 10002, xam: 1, yam: 1, zam: 1, aam: 0, xsn: 1, xsv: 1500, xtm: 150, ysn: 1, ysv: 1500, ytm: 150, zsn: 0, zsx: 1, zsv: 400, ztn: 0, ztm: 40 };

/** Board A after a reload, with the axes it still calls homed. */
async function reloaded(homed: readonly ('x' | 'y' | 'z')[], records: InterruptedRecords & { readonly unknown?: 'update' } = { previousBoards: [A] }): Promise<Harness> {
  const h = harness('en', { device: { start: 'ready', rxm: 0, id: A, eeprom: SWITCHES }, session: { manifest: EN_APPROVED, release: JOBS_RELEASE } });
  h.device.setHomed([...homed]);
  void h.session.connect(PORT, { unknown: true, ...records });
  await h.run(3000);
  expect(h.session.snapshot.identity?.id).toBe(A);
  expect(h.session.read(['x', 'y', 'z', 'a']).allowed).toBe(true);
  await h.run(400);
  return h;
}

const XYZ = ['x', 'y', 'z'] as const;
const state = ({ session: { snapshot: s } }: Harness) => ({ base: s.base, unknown: s.overlays.includes('UNKNOWN'), board: s.notices.reloadBoard });

it.each<[string, readonly ('x' | 'y' | 'z')[], readonly string[] | undefined, ReturnType<typeof state>]>([
  ['the same board, homed', XYZ, [A], { base: 'CONNECTED_UNKNOWN', unknown: true, board: 'same' }],
  ['the same board, one axis homed', ['z'], [A], { base: 'CONNECTED_UNKNOWN', unknown: true, board: 'same' }],
  ['the same board, not homed', [], [A], { base: 'IDLE_UNHOMED', unknown: false, board: undefined }],
  ['another board, homed', XYZ, [B], { base: 'CONNECTED_UNKNOWN', unknown: true, board: 'different' }],
  ['another board, not homed', [], [B], { base: 'IDLE_UNHOMED', unknown: false, board: undefined }],
  ['an unfinished session without a board, not homed', [], undefined, { base: 'CONNECTED_UNKNOWN', unknown: true, board: undefined }],
])('%s', async (_name, homed, previousBoards, expected) => {
  expect(state(await reloaded(homed, { previousBoards }))).toEqual(expected);
});

it.each<[string, InterruptedRecords]>([
  ['job', { interruptedJobs: new Map([[A, null]]) }],
  ['homing search', { interruptedHomes: new Map([[A, ['x'] as const]]) }],
])('a cut-off %s keeps its own check, homed or not', async (_name, cut) => {
  for (const homed of [[], XYZ]) {
    const h = await reloaded(homed, { previousBoards: [A], ...cut });
    expect(state(h)).toEqual({ base: 'CONNECTED_UNKNOWN', unknown: true, board: undefined });
    expect(h.session.request({ intent: 'positionVerify' }).allowed).toBe(false);
    expect(h.session.snapshot.notices.positionSettled).toBeUndefined();
  }
});

it('a loss this session saw itself is not decided by the board', async () => {
  const h = await reloaded([]);
  h.endpoint.disconnect();
  await h.run(1000);
  h.session.acknowledgeLost();
  h.endpoint.reconnect();
  await h.run(100);
  void h.session.connect(PORT, { unknown: true, previousBoards: [A] });
  await h.run(3000);
  expect(state(h)).toEqual({ base: 'CONNECTED_UNKNOWN', unknown: true, board: undefined });
});

it('the answer settles the position; an unhomed board that ends the check does not', async () => {
  const homed = await reloaded(XYZ);
  expect(homed.session.snapshot.notices.positionSettled).toBeUndefined();
  expect(homed.session.request({ intent: 'positionVerify' })).toEqual({ allowed: true });
  expect(homed.session.snapshot).toMatchObject({ overlays: [], notices: { positionSettled: true } });
  expect((await reloaded([])).session.snapshot.notices.positionSettled).toBeUndefined();
});

it('after an update the check for the restore ends UNKNOWN and settles no earlier session; Set position still does', async () => {
  const h = await reloaded(XYZ, { unknown: 'update' });
  expect(h.session.snapshot.notices.previousLiveSession).toBeUndefined();
  expect(h.session.request({ intent: 'positionVerify', forRestore: true })).toEqual({ allowed: true });
  expect(h.session.snapshot.overlays).toEqual([]);
  expect(h.session.snapshot.notices.positionSettled).toBeUndefined();
  expect(h.session.request({ intent: 'setMachinePosition', axes: [...XYZ] })).toEqual({ allowed: true });
  await h.run(5000);
  expect(h.session.snapshot.notices.positionSettled).toBe(true);
});

it('Set position settles it once the board has confirmed it', async () => {
  const h = await reloaded(XYZ);
  expect(h.session.request({ intent: 'setMachinePosition', axes: [...XYZ] })).toEqual({ allowed: true });
  expect(h.session.snapshot.notices.positionSettled).toBeUndefined();
  await h.run(5000);
  expect(h.session.snapshot).toMatchObject({ overlays: [], notices: { positionSettled: true } });
});

it('homing settles it when every axis is homed, not after one', async () => {
  const h = await reloaded([]);
  expect(h.session.request({ intent: 'home', axes: ['z'] })).toEqual({ allowed: true });
  await h.run(60_000);
  expect(h.session.snapshot.notices).toMatchObject({ homedAxes: ['z'] });
  expect(h.session.snapshot.notices.positionSettled).toBeUndefined();
  expect(h.session.request({ intent: 'home', axes: ['x', 'y'] })).toEqual({ allowed: true });
  await h.run(120_000);
  expect(h.session.snapshot).toMatchObject({ base: 'IDLE_HOMED', notices: { positionSettled: true } });
});

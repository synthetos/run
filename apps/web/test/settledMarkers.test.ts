/**
 * A marker of another board remembers which boards were settled in a session that began while it was there (SAFETY
 * §4.6). For those boards it counts as absent at the next connect; for its own board and every other one it stays.
 */
import { expect, it, vi } from 'vitest';
import { memoryDeviceSafety, type DeviceSafetyStore } from '../src/live/deviceSafety.ts';
import { beginLiveMarker, LIVE_MARKER_KEY, markLive, previousBoards, previousSessionEnded, previousSessions, trackLive } from '../src/live/liveMarker.ts';
import { openRequest } from '../src/live/openPort.ts';
import { MAX_PREVIOUS_BOARDS } from '../src/machine-worker/previousSessionsRpc.ts';
import { parseRequest } from '../src/machine-worker/rpc.ts';
import { PORT, rig } from './firmwareRig.ts';

const A = 'SIM-EN-0001';
const B = 'SIM-EN-0002';
const C = 'SIM-EN-0003';
const ROW_A = `${LIVE_MARKER_KEY}:a`;
const marked = (more: object = {}) => memoryDeviceSafety({ [ROW_A]: { since: 'cut', id: A, ...more } });
const flush = () => new Promise((r) => { setTimeout(r, 0); });

const report = (store: DeviceSafetyStore, id: string | undefined, positionSettled?: true) => trackLive(store, {
  identity: (id === undefined ? null : { id }) as never, notices: (positionSettled ? { positionSettled } : {}) as never,
});

/** A session of board `id` from its first report to its settled position. */
async function settle(store: DeviceSafetyStore, id: string | undefined, between: () => Promise<void> = async () => undefined) {
  await beginLiveMarker(store, new Date());
  report(store, id);
  await between();
  report(store, id, true);
  await flush();
}

const pairs = async (store: DeviceSafetyStore) => (await previousSessions(store))?.settledBoards;

it('settling B marks the row of A for B, and keeps its board and its time', async () => {
  const store = marked();
  await settle(store, B);
  expect(await store.get(ROW_A)).toEqual({ since: 'cut', id: A, settledFor: [B] });
  expect(await pairs(store)).toEqual([[A, B]]);
  await settle(store, C);
  await settle(store, B);
  expect(await store.get(ROW_A)).toEqual({ since: 'cut', id: A, settledFor: [B, C] });
});

it('a session that was not settled marks nothing', async () => {
  const store = marked();
  await beginLiveMarker(store, new Date());
  report(store, B);
  await flush();
  expect(await store.get(ROW_A)).toEqual({ since: 'cut', id: A });
});

it('a marker another tab wrote during the session of B still counts for B', async () => {
  const store = marked();
  await settle(store, B, () => store.set(`${LIVE_MARKER_KEY}:other-tab`, { since: 'later', id: A }));
  expect(await store.get(ROW_A)).toMatchObject({ settledFor: [B] });
  expect(await store.get(`${LIVE_MARKER_KEY}:other-tab`)).toEqual({ since: 'later', id: A });
  // Two sessions of A, and only one was there before B was settled: A counts.
  expect(await pairs(store)).toEqual([]);
});

it('a board without a known id marks nothing', async () => {
  for (const id of [undefined, ' ', 'x'.repeat(65)]) {
    const store = marked();
    await settle(store, id);
    expect(await store.get(ROW_A)).toEqual({ since: 'cut', id: A });
  }
});

it('a marker without a board is never marked: it goes, as before, and until then no board is named', async () => {
  const store = memoryDeviceSafety({ [ROW_A]: { since: 'cut', settledFor: [B] } });
  expect(await previousSessions(store)).toBeNull();
  await settle(store, B);
  expect(await store.get(ROW_A)).toBeUndefined();
});

it.each([['text', B], ['a number in the list', [B, 5]], ['an empty id', [B, ' ']], ['an id that is too long', [B, 'x'.repeat(65)]],
  ['too many', Array.from({ length: MAX_PREVIOUS_BOARDS + 1 }, (_, i) => `BOARD-${i}`)], ['null', null]])('a mark that makes no sense counts as none: %s', async (_name, settledFor) => {
  const store = marked({ settledFor });
  expect(await previousSessions(store)).toEqual({ previousBoards: [A], settledBoards: [] });
  await settle(store, C);
  expect(await store.get(ROW_A)).toEqual({ since: 'cut', id: A, settledFor: [C] });
});

it('a full row forgets its oldest mark, and the request never holds more pairs than the worker accepts', async () => {
  const many = Array.from({ length: MAX_PREVIOUS_BOARDS }, (_, i) => `BOARD-${i}`);
  const store = marked({ settledFor: many });
  await settle(store, B);
  expect(await store.get(ROW_A)).toEqual({ since: 'cut', id: A, settledFor: [...many.slice(1), B] });
  await store.set(`${LIVE_MARKER_KEY}:c`, { since: 'cut', id: C, settledFor: many });
  const previous = (await previousSessions(store))!;
  expect(previous.settledBoards).toHaveLength(MAX_PREVIOUS_BOARDS);
  expect(parseRequest(openRequest(PORT, previous))).not.toBeNull();
});

it('a store that cannot be read names no board, and a mark that cannot be written leaves the marker counting', async () => {
  const store = marked();
  const { get, set } = store;
  const own = `${LIVE_MARKER_KEY}:b`;
  await store.set(own, { since: 'cut', id: B });
  vi.spyOn(store, 'set').mockImplementation((key, value) => (key === ROW_A ? Promise.reject(new Error('full')) : set(key, value)));
  await settle(store, B);
  expect(await pairs(store)).toEqual([]);
  expect(await store.get(own), 'its own earlier marker still goes').toBeUndefined();
  vi.spyOn(store, 'get').mockImplementation((key) => (key === ROW_A ? Promise.reject(new Error('gone')) : get(key)));
  expect(await previousSessions(store)).toBeNull();
});

it('a tab that is still live on A writes its row again: A counts again', async () => {
  const store = memoryDeviceSafety();
  await beginLiveMarker(store, new Date());
  report(store, A);
  const [row] = await store.keys(LIVE_MARKER_KEY);
  const tab = { ...store };
  await settle(tab, B);
  expect(await store.get(row!)).toMatchObject({ id: A, settledFor: [B] });
  await markLive(store, new Date());
  expect(await store.get(row!)).toMatchObject({ id: A });
  expect(await pairs(store)).toEqual([]);
});

it('the clock decides nothing: a marker dated after the settling session is marked all the same', async () => {
  const store = marked({ since: '2099-01-01T00:00:00.000Z' });
  await settle(store, B);
  expect(await pairs(store)).toEqual([[A, B]]);
});

it('before connecting, the previous session is still shown while the marker of A is there', async () => {
  const store = marked({ settledFor: [B] });
  expect(await previousBoards(store)).toEqual([A]);
  expect(await previousSessionEnded(store, false)).toBe(true);
});

it.each([
  ['another request without boards', { previousBoards: undefined }],
  ['a list that is no array', { settledBoards: 'x' }],
  ['a pair of one', { settledBoards: [[A]] }],
  ['a pair of three', { settledBoards: [[A, B, C]] }],
  ['no pair', { settledBoards: [A] }],
  ['an empty id', { settledBoards: [[A, ' ']] }],
  ['a marker the request does not name', { settledBoards: [[C, B]] }],
  ['too many', { settledBoards: Array.from({ length: MAX_PREVIOUS_BOARDS + 1 }, (_, i) => [A, `BOARD-${i}`]) }],
])('the worker refuses %s', (_name, wrong) => {
  const request = { ...openRequest(PORT, { previousBoards: [A], settledBoards: [[A, B]] }) };
  expect(parseRequest(request)).toEqual(request);
  const { previousBoards: _boards, ...rest } = request;
  expect(parseRequest('previousBoards' in wrong ? rest : { ...request, ...wrong })).toBeNull();
});

it.each([[A, ['UNKNOWN'], 'same'], [B, [], undefined], [C, ['UNKNOWN'], 'different']])('through the worker, %s homed', async (id, overlays, board) => {
  const store = marked();
  await settle(store, B);
  for (const key of await store.keys(LIVE_MARKER_KEY)) if (key !== ROW_A) await store.delete(key);
  const page = rig({ board: { id } });
  expect(await page.call(openRequest(PORT, (await previousSessions(store))!))).toMatchObject({ ok: true });
  await page.until(() => page.host.session.snapshot.base === 'IDENTIFYING');
  page.board.app?.setHomed(['z']);
  await page.until(() => false, 10_000);
  const s = page.host.session.snapshot;
  expect(s.identity?.id).toBe(id);
  expect(s.overlays).toEqual(overlays);
  expect(s.notices.reloadBoard).toBe(board);
});

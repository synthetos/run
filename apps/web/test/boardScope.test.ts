/** The markers of unfinished sessions, each with its board (SAFETY §4.6): what they say at the next connect, and what removes them. */
import { expect, it } from 'vitest';
import { memoryDeviceSafety, type DeviceSafetyStore } from '../src/live/deviceSafety.ts';
import { beginLiveMarker, cleanDisconnect, LIVE_MARKER_KEY, markLive, previousBoards, previousSessionEnded, trackLive } from '../src/live/liveMarker.ts';
import { openRequest } from '../src/live/openPort.ts';
import { PORT, rig } from './firmwareRig.ts';

const A = 'SIM-EN-0001';
const B = 'SIM-EN-0002';

async function identify(id: string, previous: boolean | readonly string[], homed = false) {
  const board = rig({ board: { id } });
  expect(await board.call(openRequest(PORT, typeof previous === 'boolean' ? previous : { previousBoards: previous }))).toMatchObject({ ok: true });
  if (homed) {
    await board.until(() => board.host.session.snapshot.base === 'IDENTIFYING');
    board.board.app?.setHomed(['z']);
  }
  await board.until(() => false, 10_000);
  const s = board.host.session.snapshot;
  expect(s.identity?.id).toBe(id);
  expect(s.classification?.mode).toBe('full');
  expect(s.reports.phase).toBe('done');
  expect(s.live).toMatchObject({ stat: 1, hold: 0, qr: 32, vel: 0 });
  return board;
}

it.each([A, B])('only complete zero reads release a reload on %s with ordinary unhomed rights', async id => {
  const current = (await identify(id, [A])).host.session.snapshot;
  const fresh = (await identify(id, false)).host.session.snapshot;
  expect(current.base).toBe('IDLE_UNHOMED');
  expect(current.base).toBe(fresh.base);
  expect(current.overlays).toEqual(fresh.overlays);
  expect(current.missingSwitchAxes).toEqual(fresh.missingSwitchAxes);
  expect(current.notices.homedAxes).toEqual(fresh.notices.homedAxes);
  expect(current.notices.positionCheckRequired).toBeUndefined();
});

it('retains UNKNOWN for an old timestamp without an id', async () => {
  const board = await identify(B, true);
  expect(board.host.session.snapshot.overlays).toEqual(['UNKNOWN']);
});

it.each([[A, 'same'], [B, 'different']])('never verifies a previously homed axis on %s', async (id, kind) => {
  const s = (await identify(id, [A], true)).host.session.snapshot;
  expect(s.overlays).toEqual(['UNKNOWN']);
  expect(s.notices.reloadBoard).toBe(kind);
  expect(s.notices.positionCheckRequired).toBe(true);
});

/** A page that goes live on `store`; the page before it ends there, without a Disconnect. */
async function live(store: DeviceSafetyStore, id?: string) {
  await beginLiveMarker(store, new Date());
  const seen = (positionSettled?: true) => trackLive(store, {
    identity: id === undefined ? null : { id } as never, notices: (positionSettled ? { positionSettled } : {}) as never,
  });
  seen();
  return {
    settle: async () => { seen(true); await new Promise((r) => { setTimeout(r, 0); }); },
    disconnect: () => cleanDisconnect(async () => ({ ok: true }), store, () => {}),
  };
}

it('closing B preserves the unfinished marker for A and an unknown identity never releases it', async () => {
  const store = memoryDeviceSafety();
  await live(store, A);
  expect(await previousBoards(store)).toEqual([A]);
  await live(store);
  expect(await previousBoards(store)).toBeNull();
  const b = await live(store, B);
  await b.settle();
  expect(new Set(await previousBoards(store))).toEqual(new Set([A, B]));
  await b.disconnect();
  expect(await previousBoards(store)).toEqual([A]);
  await markLive(store, new Date());
  expect(await previousBoards(store)).toBeNull();
  expect(await previousSessionEnded(store, false)).toBe(true);
});

it('a clean Disconnect without an answer keeps the earlier crash of the same board', async () => {
  const store = memoryDeviceSafety();
  await live(store, A);
  await (await live(store, A)).disconnect();
  expect(await previousBoards(store)).toEqual([A]);
});

it('a settled position forgets every earlier session of this board, and keeps its own until Disconnect', async () => {
  const store = memoryDeviceSafety();
  await live(store, A);
  await live(store, A);
  const now = await live(store, A);
  await now.settle();
  expect(await store.keys(LIVE_MARKER_KEY)).toHaveLength(1);
  expect(await previousBoards(store)).toEqual([A]);
  await now.disconnect();
  expect(await previousBoards(store)).toEqual([]);
});

it('a settled position also forgets a marker without a board: an older Run, or a crash before the board answered', async () => {
  const store = memoryDeviceSafety();
  await markLive(store, new Date());
  await live(store);
  const now = await live(store, B);
  expect(await previousBoards(store)).toBeNull();
  await now.settle();
  await now.disconnect();
  expect(await previousSessionEnded(store, false)).toBe(false);
});

it('leaves a session alone that started after this one, in another tab', async () => {
  const store = memoryDeviceSafety();
  const now = await live(store, A);
  await store.set(LIVE_MARKER_KEY + ':other-tab', { since: 'later', id: A });
  await now.settle();
  await now.disconnect();
  expect(await previousBoards(store)).toEqual([A]);
});

it('more boards than the worker accepts count as unknown boards', async () => {
  const store = memoryDeviceSafety();
  for (let i = 0; i < 257; i += 1) await store.set(`${LIVE_MARKER_KEY}:${i}`, { since: 'x', id: `BOARD-${i}` });
  expect(await previousBoards(store)).toBeNull();
  await store.delete(`${LIVE_MARKER_KEY}:0`);
  expect(await previousBoards(store)).toHaveLength(256);
  await store.set(`${LIVE_MARKER_KEY}:1`, { since: 'x', id: 'x'.repeat(1000) });
  expect(await previousBoards(store)).toBeNull();
});

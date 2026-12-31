import { expect, it } from 'vitest';
import { memoryDeviceSafety } from '../src/live/deviceSafety.ts';
import { beginLiveMarker, cleanDisconnect, identifyLive, markLive, previousBoards, previousSessionEnded } from '../src/live/liveMarker.ts';
import { openRequest } from '../src/live/openPort.ts';
import { PORT, rig } from './firmwareRig.ts';

const A = 'SIM-EN-0001';
const B = 'SIM-EN-0002';

async function identify(id: string, previous: boolean, previousBoards?: readonly string[], homed = false) {
  const board = rig({ board: { id } });
  expect(await board.call({ ...openRequest(PORT, previous), ...(previousBoards ? { previousBoards } : {}) })).toMatchObject({ ok: true });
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
  const current = (await identify(id, true, [A])).host.session.snapshot;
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
  const s = (await identify(id, true, [A], true)).host.session.snapshot;
  expect(s.overlays).toEqual(['UNKNOWN']);
  expect(s.notices.reloadBoard).toBe(kind);
  expect(s.notices.positionCheckRequired).toBe(true);
});

it('closing B preserves the unfinished marker for A and an unknown identity never releases it', async () => {
  const store = memoryDeviceSafety();
  await beginLiveMarker(store, new Date());
  identifyLive(store, A);
  expect(await previousBoards(store)).toEqual([A]);
  await beginLiveMarker(store, new Date());
  expect(await previousBoards(store)).toBeNull();
  identifyLive(store, B);
  expect(new Set(await previousBoards(store))).toEqual(new Set([A, B]));
  await cleanDisconnect(async () => ({ ok: true }), store, () => {});
  expect(await previousBoards(store)).toEqual([A]);
  await markLive(store, new Date());
  expect(await previousBoards(store)).toBeNull();
  expect(await previousSessionEnded(store, false)).toBe(true);
});

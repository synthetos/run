import { expect, it } from 'vitest';
import { memoryDeviceSafety } from '../src/live/deviceSafety.ts';
import { cleanDisconnect, markLive, previousSessionEnded } from '../src/live/liveMarker.ts';
import { openRequest } from '../src/live/openPort.ts';
import { PORT, rig } from './firmwareRig.ts';

const A = 'SIM-EN-0001';
const B = 'SIM-EN-0002';

async function identify(id: string, previous: boolean) {
  const board = rig({ board: { id } });
  expect(await board.call(openRequest(PORT, previous))).toMatchObject({ ok: true });
  await board.until(() => false, 10_000);
  const s = board.host.session.snapshot;
  expect(s.identity?.id).toBe(id);
  expect(s.classification?.mode).toBe('full');
  expect(s.reports.phase).toBe('done');
  expect(s.live).toMatchObject({ stat: 1, hold: 0, qr: 32, vel: 0 });
  return board;
}

// Characterize main until the owner decides the two W6 exceptions.
it('today an unrelated board inherits UNKNOWN and its clean disconnect clears the first marker', async () => {
  const store = memoryDeviceSafety();
  await identify(A, false);
  await markLive(store, new Date());
  const b = await identify(B, await previousSessionEnded(store, false));
  expect(b.host.session.snapshot.overlays).toEqual(['UNKNOWN']);
  await markLive(store, new Date());
  await cleanDisconnect(() => b.call({ v: 3, kind: 'close' }), store, () => {});
  expect(await previousSessionEnded(store, false)).toBe(false);
});

// Pending proposal only. No runtime caller. The worker must establish the
// reload-only cause and complete resting reads before considering identity.
interface Evidence {
  prior: readonly (string | null)[];
  id: string | null;
  cause: 'reload' | 'lost' | 'discard' | 'restore' | 'reset' | 'interrupted' | 'orphan';
  completeRestingRead: boolean;
  axes: readonly string[];
  home: unknown;
  hom: Readonly<Record<string, unknown>>;
}

function proposed(e: Evidence) {
  if (e.cause !== 'reload' || !e.completeRestingRead || !e.id?.trim() ||
      !e.prior.length || e.prior.some(id => !id?.trim()) || !e.axes.length) return 'retain';
  if (e.home !== 0 && e.home !== 1) return 'retain';
  if (!e.axes.every(a => e.hom[a] === 0 || e.hom[a] === 1)) return 'retain';
  if (!e.prior.includes(e.id)) return 'fresh';
  return e.home === 0 && e.axes.every(a => e.hom[a] === 0) ? 'fresh' : 'retain';
}

const evidence: Evidence = {
  prior: [A], id: A, cause: 'reload', completeRestingRead: true,
  axes: ['x', 'y', 'z'], home: 1, hom: { x: 1, y: 1, z: 1 },
};

it('only a different known board or confirmed all-zero readings qualify', () => {
  expect(proposed(evidence)).toBe('retain');
  expect(proposed({ ...evidence, id: B })).toBe('fresh');
  expect(proposed({ ...evidence, id: B, prior: [B, A] })).toBe('retain');
  expect(proposed({ ...evidence, home: 0, hom: { x: 0, y: 0, z: 0 } })).toBe('fresh');
  expect(proposed({ ...evidence, home: 0, hom: { x: 0, y: 0, z: 1 } })).toBe('retain');
  expect(proposed({ ...evidence, home: 0, axes: ['x', 'y', 'z', 'a'], hom: { x: 0, y: 0, z: 0 } })).toBe('retain');
});

it('incomplete evidence and independent checks retain their current treatment', () => {
  const other = { ...evidence, id: B };
  for (const cause of ['lost', 'discard', 'restore', 'reset', 'interrupted', 'orphan'] as const) {
    expect(proposed({ ...other, cause })).toBe('retain');
  }
  for (const missing of [{ prior: [A, null] }, { id: null }, { completeRestingRead: false }, { home: null }, { hom: {} }]) {
    expect(proposed({ ...other, ...missing })).toBe('retain');
  }
});

it.each([A, B])('the proposed fresh route for %s gets only the ordinary unhomed state', async id => {
  const current = (await identify(id, true)).host.session.snapshot;
  const home = current.values['home'];
  const hom = current.values['hom'];
  expect(home).toMatchObject({ status: 0, value: 0 });
  expect(hom).toMatchObject({ status: 0, value: { x: 0, y: 0, z: 0 } });
  const route = proposed({ ...evidence, id, home: home?.value, hom: hom?.value as Record<string, unknown> });
  expect(route).toBe('fresh');
  const routed = (await identify(id, route !== 'fresh')).host.session.snapshot;
  const fresh = (await identify(id, false)).host.session.snapshot;
  expect(routed.base).toBe('IDLE_UNHOMED');
  expect(routed.notices.homedAxes ?? []).toEqual([]);
  expect(routed.job).toBeNull();
  expect(routed).toEqual(fresh);
});

// One marker per session, never a shared read/modify/write of the entire map.
// A crash before identification leaves a provisional marker with no id.
it('draft storage keeps A through B, including a second unfinished session on A', async () => {
  const store = memoryDeviceSafety();
  const key = (session: string) => 'liveSession:' + session;
  async function prior(): Promise<(string | null)[]> {
    const ids: (string | null)[] = [];
    for (const k of await store.keys('liveSession')) {
      const row = await store.get(k);
      ids.push(row && typeof row === 'object' && 'id' in row && typeof row.id === 'string' ? row.id : null);
    }
    return ids;
  }
  await store.set(key('one'), { id: A });
  const beforeB = await prior();
  await store.set(key('two'), { id: null });
  expect(proposed({ ...evidence, id: B, prior: beforeB })).toBe('fresh');
  expect(proposed({ ...evidence, id: B, prior: await prior() })).toBe('retain');
  await store.set(key('two'), { id: B });
  expect(proposed({ ...evidence, id: B, prior: await prior() })).toBe('retain');
  await store.delete(key('two'));
  expect(await prior()).toEqual([A]);
  await store.set(key('three'), { id: A });
  await store.delete(key('three'));
  expect(await prior()).toEqual([A]);
  await markLive(store, new Date());
  expect(proposed({ ...evidence, id: B, prior: await prior() })).toBe('retain');
});

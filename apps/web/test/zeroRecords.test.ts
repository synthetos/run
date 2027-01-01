/** The work zeros a restart left open outlive the page: kept per board, until each is set again (SAFETY §3, H19, H72). */
import { expect, it, onTestFinished, vi } from 'vitest';
import { initialState, type SessionState, type ZeroRecord } from '@synthetos/machine';
import { confirmFor, load } from '../../../packages/machine/test/jobHarness.ts';
import { connected, cutting, FILE, ID, open, restarted, setPosition, setZero } from '../../../packages/machine/test/restartHarness.ts';
import type { Harness } from '../../../packages/machine/test/sessionHarness.ts';
import { ZeroRecords } from '../src/machine-worker/zeroRecords.ts';
import { rig } from './firmwareRig.ts';

type Store = Map<string, ZeroRecord>;

/** A page: a session of its own on a board, with the records fed as the worker feeds them. */
async function page(store: Store) {
  const records = new ZeroRecords(store);
  const { h } = await connected({ zeroRecords: await records.load() });
  h.session.subscribe(() => records.observe(h.session.state));
  return { h, records };
}
const press = async (h: Harness, file = FILE) => { await load(h, file); return h.session.startJob([], confirmFor(h)); };

it('a reload of the page keeps Start refused, and each zero that is set goes from the record', async () => {
  const store: Store = new Map();
  const first = await page(store);
  await cutting(first.h);
  await restarted(first.h);
  await setPosition(first.h);
  await setZero(first.h, ['x']);
  await first.records.load();
  expect(store.get(ID)?.zeros).toEqual({ ...open('restart'), 1: { y: 'restart', z: 'restart' } });

  const { h, records } = await page(store);
  expect(await press(h)).toMatchObject({ allowed: false, reason: 'The board restarted. Set Y and Z zero again.' });
  await setZero(h);
  expect(await press(h)).toEqual({ allowed: true });
  await records.load();
  expect(store.get(ID)?.zeros).toEqual(open('restart', undefined, [2, 3, 4, 5, 6]));
});

const state = (positionCount: Partial<SessionState['positionCount']>): SessionState => {
  const initial = initialState();
  return { ...initial, positionCount: { ...initial.positionCount, ...positionCount } };
};
const Z_OPEN = { zeros: { 1: { z: 'restart' } }, switchZeros: {} } as const;

it('the record of a board goes with its last open zero, and the other boards keep theirs', async () => {
  const store: Store = new Map([['other', { zeros: open('doubt'), switchZeros: {} }]]);
  const records = new ZeroRecords(store);
  await records.load();
  records.observe(state({ id: 'v8', ...Z_OPEN }));
  await records.load();
  expect(store.get('v8')).toEqual(Z_OPEN);
  records.observe(state({ id: 'v8', zeros: {}, switchZeros: {} }));
  await records.load();
  expect([...store.keys()]).toEqual(['other']);
});

it('nothing is kept for a board without an id', async () => {
  const store: Store = new Map();
  const records = new ZeroRecords(store);
  records.observe(state({ ...Z_OPEN }));
  records.observe(state({ id: ' ', ...Z_OPEN }));
  await records.load();
  expect(store.size).toBe(0);
});

it('a store that was refused the write does not stop the next one', async () => {
  const store: Store = new Map();
  const records = new ZeroRecords(store);
  const put = vi.spyOn(store, 'set').mockImplementationOnce(() => { throw new Error('quota'); });
  records.observe(state({ id: 'v8', ...Z_OPEN }));
  records.observe(state({ id: 'v8', zeros: open('doubt'), switchZeros: {} }));
  await records.load();
  expect(put).toHaveBeenCalledTimes(2);
  expect(store.get('v8')?.zeros).toEqual(open('doubt'));
});

it.each([null, {}, { zeros: {} }, { zeros: 1, switchZeros: {} }])('a record that is not one (%j) stops the connection, like the homing records', async (broken) => {
  const store = new Map([['v8', broken]]) as unknown as Store;
  await expect(new ZeroRecords(store).load()).rejects.toThrow('safety record');
});

it('the worker hands the records to Connect and gives each change back', async () => {
  const kept: Store = new Map([['SIM-EN-0001', { zeros: open('restart'), switchZeros: {} }]]);
  const loaded = vi.spyOn(ZeroRecords.prototype, 'load').mockResolvedValue(kept);
  const observed = vi.spyOn(ZeroRecords.prototype, 'observe');
  onTestFinished(() => { loaded.mockRestore(); observed.mockRestore(); });
  const r = rig();
  await r.connect();
  const { session } = r.host;
  expect(session.snapshot.identity?.id).toBe('SIM-EN-0001');
  expect(session.snapshot.positionCount.zeros).toEqual(open('restart'));
  expect(observed.mock.lastCall?.[0].positionCount.zeros).toEqual(open('restart'));
  const go = await r.call({ v: 3, kind: 'motion', command: { op: 'goToZero', axes: ['x'], safeZ: 0 } });
  expect(go).toMatchObject({ ok: false, message: expect.stringContaining('The board restarted. Set X zero again.') as string });
});

it('a page that was told nothing starts with no open zero', async () => {
  const { h } = await page(new Map());
  expect(await press(h)).toEqual({ allowed: true });
});

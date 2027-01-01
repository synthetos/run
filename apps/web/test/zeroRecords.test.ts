/** The work zeros a restart left open outlive the page: kept per board, until each is set again (SAFETY §3, H19, H72). */
import { expect, it, onTestFinished, vi } from 'vitest';
import { initialState, type SessionState, type ZeroRecord } from '@synthetos/machine';
import { cutting, ID, open, openButG54, restarted, setPosition, setZero } from '../../../packages/machine/test/restartHarness.ts';
import { boardOn, tab } from '../../../packages/machine/test/tabs.ts';
import { ZeroRecords } from '../src/machine-worker/zeroRecords.ts';
import { rig } from './firmwareRig.ts';

type Store = Map<string, ZeroRecord>;

it('a reload of the page keeps Start refused, and each zero that is set goes from the record', async () => {
  const store: Store = new Map();
  const board = await boardOn();
  const page = () => tab(board, (clock) => new ZeroRecords(store, clock, () => board.clock.now()));
  const first = page();
  await first.open();
  await cutting(first);
  await restarted(first);
  await setPosition(first);
  await setZero(first, ['x']);
  await first.close();
  expect(store.get(ID)?.zeros).toEqual({ ...open('restart'), 1: { y: 'restart', z: 'restart', a: 'restart' } });

  const next = page();
  await next.open();
  expect(await next.start()).toMatchObject({ allowed: false, reason: 'The board restarted. Set Y and Z zero again.' });
  await setZero(next);
  expect(await next.start()).toEqual({ allowed: true });
  await next.records.load();
  expect(store.get(ID)?.zeros).toEqual(openButG54('restart'));
});

const state = (positionCount: Partial<SessionState['positionCount']>): SessionState => {
  const initial = initialState();
  return { ...initial, positionCount: { ...initial.positionCount, ...positionCount } };
};
const Z_OPEN = { zeros: { 1: { z: 'restart' } }, switchZeros: {}, frame: [] } as const;

it('each board has a record of its own', async () => {
  const other: ZeroRecord = { zeros: open('doubt'), switchZeros: {}, frame: [] };
  const store: Store = new Map([['other', other]]);
  const records = new ZeroRecords(store);
  await records.load();
  records.observe(state({ id: 'v8', ...Z_OPEN }));
  await records.load();
  expect(store.get('v8')).toEqual(Z_OPEN);
  records.observe(state({ id: 'v8', zeros: {}, switchZeros: {} }));
  await records.load();
  expect([...store]).toEqual([['other', other], ['v8', { zeros: {}, switchZeros: {}, frame: [] }]]);
});

it('a failed write without a record in the store is handed back whole', async () => {
  const store: Store = new Map();
  const records = new ZeroRecords(store);
  vi.spyOn(store, 'set').mockImplementation(() => { throw new Error('quota'); });
  records.observe(state({ id: 'v8', ...Z_OPEN }));
  expect((await records.load()).get('v8')).toEqual(Z_OPEN);
  expect(store.size).toBe(0);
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

const EMPTY = { zeros: {}, switchZeros: {}, frame: [] };

it.each([null, {}, { zeros: {} }, { ...EMPTY, zeros: 1 }, { ...EMPTY, frame: 1 }, { ...EMPTY, shifted: 1 }, { ...EMPTY, inhibited: 1 }, { ...EMPTY, look: { up: 'x', at: 1 } }, { ...EMPTY, look: { up: 1 } }])('a record that is not one (%j) stops the connection, like the homing records', async (broken) => {
  const store = new Map([['v8', broken]]) as unknown as Store;
  await expect(new ZeroRecords(store).load()).rejects.toThrow('safety record');
});

it('the worker hands the records to Connect and gives each change back', async () => {
  const kept: Store = new Map([['SIM-EN-0001', { zeros: open('restart'), switchZeros: {}, frame: [] }]]);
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

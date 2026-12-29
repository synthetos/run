import { expect, it } from 'vitest';
import { initialState } from '@synthetos/machine';
import { HomeRecords } from '../src/machine-worker/homeRecords.ts';

it('keeps the interrupted axes through clean disconnect, reload and another board', async () => {
  const store = new Map();
  const worker = new HomeRecords(store);
  const initial = initialState();
  const state = { ...initial, identity: { id: 'v8' }, live: { ...initial.live, interruptedHome: ['z'] as const } };
  await worker.prepare(() => ({ ...initial, identity: state.identity }), ['z']);
  worker.observe({ ...initial, identity: state.identity,
    motion: { op: 'home', phase: 'homing', axes: ['z'] } as unknown as NonNullable<typeof initial.motion> });
  expect((await worker.load()).get('v8')).toEqual(['z']);
  worker.observe(state);
  worker.observe(initial);
  const reload = new HomeRecords(store);
  expect((await reload.load()).get('v8')).toEqual(['z']);
  reload.observe({ ...initial, identity: { id: 'other' } });
  reload.observe(state);
  expect((await reload.load()).get('v8')).toEqual(['z']);
  reload.observe({ ...initial, identity: state.identity, notices: { ...initial.notices, position: { by: 'hand', at: 42 } } });
  expect((await new HomeRecords(store).load()).size).toBe(0);
});

it('commits before dispatch, refuses failed storage and never dispatches across a stop', async () => {
  const store = new Map();
  const worker = new HomeRecords(store);
  const initial = initialState();
  let state = { ...initial, identity: { id: 'v8' } };
  const prepare = () => worker.prepare(() => state, ['z']);
  const pending = prepare();
  state = { ...state, sent: { ...state.sent, realtime: 1 } };
  expect(await pending).toBe(false);
  expect(await prepare()).toBe(true);
  expect(store.get('v8')).toEqual(['z']);
  store.set = () => { throw new Error('quota'); };
  let sent = false;
  const reply = await worker.dispatch({ current: () => state, guard: { stops: 0 } }, ['z'], () => null, () => { sent = true; return null; });
  expect(reply).toMatchObject({ ok: false, message: 'Run could not save the board safety record.' });
  expect(sent).toBe(false);
});

it('refuses to load a damaged record', async () => {
  await expect(new HomeRecords(new Map([['v8', []]])).load()).rejects.toThrow();
});

it('a Stop without a byte cancels pending Home', async () => {
  const state = { ...initialState(), identity: { id: 'v8' } };
  const worker = new HomeRecords(new Map());
  const guard = { stops: 0 };
  let sent = false;
  const pending = worker.dispatch({ current: () => state, guard }, ['z'], () => null, () => { sent = true; return null; });
  guard.stops++;
  expect(await pending).toMatchObject({ ok: false, message: 'The request was not decided.' });
  expect(sent).toBe(false);
});

it('drops only the search record after its verified recovery while a full position check remains', async () => {
  const store = new Map<string, readonly 'z'[]>([['v8', ['z']]]);
  const worker = new HomeRecords(store);
  const initial = initialState();
  const state = { ...initial, identity: { id: 'v8' }, overlays: ['UNKNOWN'] as const };
  worker.observe({ ...state, live: { ...state.live, interruptedHome: ['z'] } });
  worker.observe({ ...state, notices: { ...state.notices, recoveredSearch: { at: 42 } } });
  expect((await worker.load()).has('v8')).toBe(false);
});

import { expect, it } from 'vitest';
import { initialState } from '@synthetos/machine';
import { HomeRecords } from '../src/machine-worker/homeRecords.ts';

it('keeps the interrupted axes through clean disconnect, reload and another board', async () => {
  const store = new Map();
  const worker = new HomeRecords(store);
  const initial = initialState();
  const state = { ...initial, identity: { id: 'v8' }, live: { ...initial.live, interruptedHome: ['z'] as const } };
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

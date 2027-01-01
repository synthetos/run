import { expect, it } from 'vitest';
import { pack, unpack, type Context } from '../src/packing.ts';
import vectors from './fixtures/pendant-v2.json' with { type: 'json' };
const ctx: Context = { from: 'phone', channel: 'relay', features: 5, axes: 7 };
const row = (id: number) => vectors.valid.find(v => v.value.id === id)?.value;
const group = (ids: number[]) => ids.map(row);

it('round trips each record, enforcing sender and canonical padding', () => {
  for (const {from,value,hex} of vectors.valid) {
    const c = { ...ctx, from, features: 37 };
    const input = value.id === 5 ? group([1,5]) : value.id === 74 ? group([74,65]) : [value];
    const wire = pack(c,input);
    if (!wire) throw new Error(hex);
    expect(unpack(c,wire)).toEqual(input);
    expect(unpack({...c,from:'other'},wire)).toBeNull();
    expect(unpack(c,wire.slice(1))).toBeNull();
    expect(unpack(c,new Uint8Array([...wire,...new Uint8Array(wire.length)]))).toBeNull();
    expect(unpack(c,wire.fill(1,hex.length / 2 + 1))).toBeNull();
  }
});
it('P20 rejects the entire batch including a valid prefix', () => {
  const frame = pack(ctx,group([1,5]));
  if (!frame) throw new Error();
  for (const offset of [16,17,40]) expect(unpack(ctx,frame.slice().fill(255,offset,offset+1))).toBeNull();
  expect(unpack(ctx,new Uint8Array(64))).toBeNull();
  expect(pack(ctx,[{}])).toBeNull();
  expect(pack(ctx,[])).toBeNull();
  expect(pack(ctx,Array(17).fill(row(1)))).toBeNull();
  const many = new Uint8Array(128);
  for (let i=0;i<17;i++) many.set([2,35,1,0],i*4);
  expect(unpack(ctx,many)).toBeNull();
});
it('constrains each channel independently, including relay alternatives', () => {
  for (const ids of [[1],[2,5],[3],[6],[16,18,19,21,6,6,6,6],[17],[4],[36]]) {
    expect(pack(ctx,group(ids))).not.toBeNull();
  }
  for (const ids of [[5],[1,2],[2,5,5],[1,6],[6,6,6,6,6],[16,16,16,16,16],[4,1],[37,37]]) {
    expect(pack(ctx,group(ids))).toBeNull();
  }
  const pc = {...ctx,from:'pc'};
  for (const ids of [[64,65,69,68,71,70],[67,67,67,67,68,71,70,70,70,70],[66],[84]]) {
    expect(pack(pc,group(ids))).not.toBeNull();
  }
  for (const ids of [[65,65],[70,70,70,70,70],[64,67],[68,68],[67,67,67,67,67]]) {
    expect(pack(pc,group(ids))).toBeNull();
  }
  expect(pack({...ctx,channel:'cmd'},group([1]))).toBeNull();
  expect(pack({...ctx,channel:'rt'},group([6]))).toBeNull();
  expect(pack({...pc,channel:'bulk'},group([70]))).toBeNull();
  expect(pack({...ctx,channel:'bulk'},group([4]))).not.toBeNull();
});
it('rejects an unknown channel even for a standalone stop', () => {
  const unknown = { ...ctx, channel: 'unknown' };
  expect(Reflect.apply(pack, null, [unknown, group([4])])).toBeNull();
  expect(Reflect.apply(unpack, null, [unknown, pack(ctx, group([4]))])).toBeNull();
});

it('requires negotiated features', () => {
  const watch = {...ctx,features:0};
  for (const id of [1,4,35]) expect(pack(watch,group([id]))).not.toBeNull();
  for (const id of [2,3,6,17,37]) expect(pack(watch,group([id]))).toBeNull();
  expect(pack(watch,[{...row(4),action:4}])).not.toBeNull();
  expect(pack(watch,[{...row(4),action:2}])).toBeNull();
  expect(pack({...watch,from:'pc'},group([84]))).toBeNull();
  expect(pack({...watch,from:'pc'},group([65]))).not.toBeNull();
});

it('sends stop detail only before Status in a negotiated computer report', () => {
  for (const channel of ['relay','rt'] as const) {
    const pc = { ...ctx, from:'pc', channel };
    expect(pack(pc,group([74,65]))).toBeNull();
    const viewer = { ...pc, features:32 };
    expect(pack(viewer,group([74,65]))).not.toBeNull();
    for (const ids of [[74],[65,74],[74,71,65],[74,74,65]]) expect(pack(viewer,group(ids))).toBeNull();
    expect(pack({...viewer,channel:'cmd'},group([74,65]))).toBeNull();
  }
});

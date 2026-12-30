import { expect, it } from 'vitest';
import { Receiver } from '../src/receiver.ts';
import { header } from '../src/frames.ts';
import { pack, unpack, type Context } from '../src/packing.ts';
import fixtures from './fixtures/pendant-v2.json' with { type:'json' };

const pc: Context = { from:'pc', features:1, channel:'rt', axes:7 };
const sample = (id: number) => fixtures.valid.find(v => v.value.id === id)?.value;
const info = (seq: number, machine: number, axes=7) => ({...sample(71),seq,machine,axes});
const status = (seq: number, machine: number, x=1) => ({
  ...sample(65),seq,machine,x,valid:257,probe:seq,posAge:4,gate:2,
});

function harness() {
  let frame = new Uint8Array(64);
  let n = 0;
  const seen: number[] = [];
  const rx = new Receiver(async () => frame, {
    end() { seen.push(-1); },
    deliver(records) {
      for (const r of records) seen.push(r.id === 65 ? Number(r.probe) : r.id);
    },
  });
  async function send(...records: unknown[]) {
    const data = pack(pc, records);
    if (!data) throw new Error('fixture');
    frame = data;
    const bytes = new Uint8Array(frame.length + 26);
    const prefix=header(n++);
    if(typeof prefix==='string')throw new Error(prefix);
    bytes.set(prefix);
    await rx.receive({...pc,axes:6},1,bytes);
  }
  return {rx,send,seen};
}

it('Q10 structural unpack ignores the receiving machine axes',()=>{
  const batch=[info(1,1), status(1,1)];
  const wire=pack(pc,batch);
  if(!wire) throw new Error();
  expect(unpack({...pc,axes:6},wire)).toEqual(batch);
});

it('Q10 uses only preceding MachineInfo and stays live through lasting mismatches',async()=>{
  const {rx,seen,send}=harness();
  await send(status(1,1));
  expect(rx.waiting).toBe(true);
  await send(info(1,1),status(2,1));
  expect(rx.waiting).toBe(false);
  await send(status(3,2,0));
  expect(rx.waiting).toBe(true);
  await send(status(4,2),info(2,2,6));
  await send(info(1,2),status(5,2));
  await send(status(6,2));
  expect(rx.waiting).toBe(true);
  expect(seen).toEqual([71,2,71]);
  await send(status(7,2,0));
  expect(rx.waiting).toBe(false);
  await send(info(3,3));
  expect(rx.waiting).toBe(true);
  await send(info(4,3),status(8,3));
  expect(rx.waiting).toBe(false);
  await send(info(5,3),status(7,3));
  expect(rx.waiting).toBe(false);
  await send(info(6,3,6));
  expect(rx.waiting).toBe(true);
  expect(seen).toEqual([71,2,71,7,71,71,8,71,71]);
});

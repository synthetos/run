import { expect, it } from 'vitest';
import { Receiver } from '../src/receiver.ts';
import { header } from '../src/frames.ts';
import { pack, type Context } from '../src/packing.ts';
import vectors from './fixtures/pendant-v2.json' with {type:'json'};

const direct = { from:'phone', channel:'rt', axes:7, features:1 } as const;
function harness() {
  const seen: number[] = [];
  let now=0;
  let n=0;
  let data=new Uint8Array();
  const rx = new Receiver(async()=>data, {
    deliver(r){ seen.push(Number(r[0]?.id)); },
    end(){ seen.push(-1); },
  },()=>now);
  async function send(id:number,count:number,c:Context=direct,advance=0){
    now+=advance;
    const plain=pack(c,[vectors.valid.find(v=>v.value.id===id)?.value]);
    if(!plain) throw new Error();
    data=plain;
    for(let i=0;i<count;i++) {
      const bytes=new Uint8Array(90);
      bytes.set(header(n++));
      await rx.receive(c,1,bytes);
    }
  }
  return {send,seen};
}
it('separates paths and buckets, allows 25 stalled frames, rejects 26 before delivery',async()=>{
  const {send,seen}=harness();
  await send(1,25);
  await send(17,30);
  await send(1,25,{...direct,channel:'relay'});
  await send(6,32,{...direct,channel:'cmd'});
  await send(2,25,direct,1250);
  expect(seen.length).toBe(137);
  await send(3,1);
  expect(seen.slice(-2)).toEqual([2,-1]);
});
it('applies only a structurally valid Pause at overflow then ends',async()=>{
  for(const id of [4,17]){
    const {send,seen}=harness();
    await send(17,30);
    await send(1,25);
    await send(id,1);
    expect(seen.slice(-2)).toEqual([id===4?4:1,-1]);
  }
});
it('refills fractional tokens continuously, not at a rolling second boundary',async()=>{
  const {send,seen}=harness();
  await send(1,25);
  await send(1,1,direct,40);
  await send(1,1,direct,39);
  expect(seen).toEqual([...Array<number>(26).fill(1),-1]);
});

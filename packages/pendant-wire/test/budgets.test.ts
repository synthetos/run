import { expect, it } from 'vitest';
import { Receiver } from '../src/receiver.ts';
import { header } from '../src/frames.ts';
import { pack, type Context } from '../src/packing.ts';
import vectors from './fixtures/pendant-v2.json' with {type:'json'};

const direct = { from:'phone', channel:'rt', axes:7, features:1 } as const;
function harness() {
  const seen: number[] = [];
  const replies:string[]=[];
  const faults:string[]=[];
  let received=0;
  let now=0;
  let n=0;
  let data=new Uint8Array();
  const rx = new Receiver(async()=>data, {
    deliver(r){ seen.push(r[0]?.id===4?Number(r[0].action):Number(r[0]?.id)); },
    reply(_,kind){replies.push(kind);},
    received(){received++;},
    end(reason){ faults.push(reason);seen.push(-1); },
  },()=>now);
  async function send(id:number|object,count=1,c:Context=direct,advance=0){
    now+=advance;
    const plain=pack(c,[typeof id==='number'?vectors.valid.find(v=>v.value.id===id)?.value:id]);
    if(!plain) throw new Error();
    data=plain;
    for(let i=0;i<count;i++) {
      const bytes=new Uint8Array(90);
      const prefix=header(n++);
      if(typeof prefix==='string')throw new Error(prefix);
      bytes.set(prefix);
      await rx.receive(c,1,bytes);
    }
  }
  return {send,seen,replies,faults,received:()=>received};
}
const stop=(opId:number,action=1)=>({id:4,action,opId,machine:1,target:action===3?1:0});
const disarm=(armId:number)=>({id:17,armId,reason:1});
const relay={...direct,channel:'relay'} as const;
it('separates paths and buckets, drops frame 26 without ending',async()=>{
  const {send,seen}=harness();
  await send(1,25);
  for(let i=1;i<=30;i++)await send(disarm(i));
  await send(1,25,{...direct,channel:'relay'});
  await send(6,32,{...direct,channel:'cmd'});
  await send(2,25,direct,1250);
  expect(seen.length).toBe(137);
  await send(3,1);
  expect(seen).toHaveLength(137);
});
it.each([1,2,3,4,5,6,17])('P36 applies new action %i before ending on session overflow',async action=>{
  const {send,seen,faults}=harness();
  for(let i=1;i<=30;i++) await send(stop(i),1,i%2?relay:direct);
  expect(seen).toEqual(Array<number>(30).fill(1));
  await send(action===17?disarm(1):stop(31,action));
  expect(seen.slice(-2)).toEqual([action,-1]);
  expect(faults).toEqual(['ProtocolError']);
});
it('P36 counts each operation once across paths and drops excess copies without ending',async()=>{
  const h=harness();
  for(let i=1;i<=6;i++) await h.send(stop(i,i));
  await h.send(disarm(2));
  await h.send(disarm(1),99);
  await h.send(stop(1),99,relay);
  expect(h.replies).toEqual(Array<string>(60).fill('copy'));
  expect(h.received()).toBe(205);
  for(let i=7;i<=29;i++) await h.send(stop(i));
  expect(h.seen).toHaveLength(30);
  expect(h.faults).toEqual([]);
  await h.send(stop(30,4));
  expect(h.seen.slice(-2)).toEqual([4,-1]);
});
it('a minute of delayed relay copies cannot spend the direct allowance',async()=>{
  const h=harness();
  for(let i=1;i<=500;i++) await h.send(stop(i),1,direct,120);
  for(let i=1;i<=500;i++) await h.send(stop(i),1,relay);
  await h.send(stop(500),1,direct);
  expect(h.seen).toHaveLength(500);
  expect(h.replies).toHaveLength(31);
  expect(h.faults).toEqual([]);
});
it('answers expired targets, still applies an old Pause and pauses before closing on a jump or mismatch',async()=>{
  for(const bad of [stop(2050,4),stop(1025,5)]){
    const h=harness();
    await h.send(stop(1));
    await h.send(stop(1025,4));
    await h.send(stop(1,4));
    await h.send(stop(1));
    await h.send(bad);
    expect(h.replies).toEqual(['expired']);
    expect(h.seen).toEqual([1,4,1,1,-1]);
  }
});
it('refills fractional tokens continuously, not at a rolling second boundary',async()=>{
  const {send,seen}=harness();
  await send(1,25);
  await send(1,1,direct,40);
  await send(1,1,direct,39);
  expect(seen).toEqual(Array<number>(26).fill(1));
  await send(1,1,direct,1);
  expect(seen).toHaveLength(27);
});

it('M59b after a stall only admitted frames reach Tick, echo and renewal processing', async()=>{
  const h=harness();
  await h.send(1,40,direct,2000);
  await h.send(2);
  expect(h.seen).toEqual(Array<number>(25).fill(1));
  expect(h.received()).toBe(41);
  await h.send(stop(1,3));
  await h.send(stop(1,3));
  expect(h.seen.slice(25)).toEqual([3]);
  expect(h.replies).toEqual(['copy']);
  expect(h.faults).toEqual([]);
});

it('M59c neither Stop nor Disarm spends realtime or drop tokens, even at exhaustion',async()=>{
  const h=harness();
  await h.send(stop(1,3));
  await h.send(disarm(1));
  await h.send(1,275);
  expect(h.seen).toHaveLength(27);
  await h.send(stop(2,3));
  await h.send(disarm(2));
  await h.send(1,275,relay);
  expect(h.seen.slice(27,29)).toEqual([3,17]);
  expect(h.faults).toEqual([]);
  await h.send(1);
  expect(h.faults).toEqual(['ProtocolError']);
});

it('M59d a continuous 50/s sender exhausts both full buckets in the twelfth second',async()=>{
  const h=harness();
  for(let i=0;i<600 && !h.faults.length;i++) await h.send(1,1,direct,20);
  expect(h.faults).toEqual(['ProtocolError']);
  // First frame at 20 ms. Frame 570 closes at 11,400 ms.
  expect(h.received()).toBe(569);
});

it('26/s for ten minutes stays connected with only 25/s delivered after the burst',async()=>{
  const h=harness();
  for(let i=0;i<600;i++) await h.send(1,26,direct,1000);
  expect(h.faults).toEqual([]);
  expect(h.received()).toBe(15600);
  expect(h.seen).toHaveLength(15000);
});

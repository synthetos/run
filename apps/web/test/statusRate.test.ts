import { afterEach, expect, it, vi } from 'vitest';
import { statusHub } from '../src/cloud/pendantV2/statusRate.ts';

afterEach(()=>{vi.useRealTimers();});
const sample=(state:number)=>({state,probe:0,valid:1,posAge:4});
const advance=(ms:number)=>vi.advanceTimersByTimeAsync(ms);

it('sends immediately to each session, then latest only in all states, without Keeps',async()=>{
  vi.useFakeTimers();
  const hub=statusHub<ReturnType<typeof sample>>();
  const a:number[]=[],b:number[]=[];
  const first=hub.open(async r=>{a.push(r.state);},()=>expect.unreachable());
  hub.publish(sample(1),0);
  await advance(30);
  const second=hub.open(async r=>{b.push(r.state);},()=>expect.unreachable());
  await advance(1);
  expect([a,b]).toEqual([[1],[1]]);
  hub.publish(sample(2),0);
  hub.publish(sample(3),0);
  await advance(69);
  expect([a,b]).toEqual([[1,3],[1]]);
  await advance(30);
  expect(b).toEqual([1,3]);
  await advance(1000);
  expect([a,b]).toEqual([[1,3,3],[1,3,3]]);
  first.close();
  second.close();
  expect(vi.getTimerCount()).toBe(0);
});

it('uses the captured mark, expires probes, prioritizes stops and drops cached data on handoff',async()=>{
  vi.useFakeTimers();
  const hub=statusHub<ReturnType<typeof sample>>();
  const seen:number[][]=[];
  const s=hub.open(async r=>{
    expect(r.posAge).toBe(4);
    seen.push([r.probe,r.valid,r.state]);
  },()=>expect.unreachable());
  s.probe(12);
  const mark=hub.mark();
  hub.publish(sample(3),mark);
  s.probe(13);
  await advance(40);
  const later=hub.mark();
  const resume=s.stopPending();
  hub.publish(sample(4),mark);
  await advance(200);
  expect(seen).toEqual([[12,257,3]]);
  resume();
  await advance(1);
  expect(seen.at(-1)).toEqual([12,257,4]);
  await advance(2000);
  expect(seen.at(-1)).toEqual([0,1,4]);
  hub.publish(sample(5),later);
  await advance(100);
  expect(seen.at(-1)).toEqual([0,1,5]);
  hub.close();
  const next=hub.open(async()=>expect.unreachable(),()=>expect.unreachable());
  await advance(2000);
  expect(vi.getTimerCount()).toBe(0);
  next.close();
});

it('posts a trailing mark for a burst without changing the earlier mapping',async()=>{
  vi.useFakeTimers();
  const marks:number[]=[],seen:number[]=[];
  const hub=statusHub<ReturnType<typeof sample>>(n=>marks.push(n));
  const lane=hub.open(async r=>{seen.push(r.probe);},()=>expect.unreachable());
  lane.probe(7);
  const first=hub.mark();
  await advance(10);
  lane.probe(8);
  hub.mark();
  lane.probe(9);
  hub.mark();
  await advance(29);
  expect(marks).toEqual([1]);
  await advance(1);
  expect(marks).toEqual([1,2]);
  hub.publish(sample(1),first);
  await advance(1);
  hub.publish(sample(2),2);
  await advance(100);
  expect(seen).toEqual([7,9]);
  hub.close();
});

it('never borrows another session probe or overlaps a slow seal',async()=>{
  vi.useFakeTimers();
  const hub=statusHub<ReturnType<typeof sample>>();
  let finish!:()=>void;
  const wait=new Promise<void>(resolve=>{finish=resolve;});
  const slow:number[]=[],fast:number[]=[];
  const a=hub.open(async r=>{slow.push(r.probe);await wait;},()=>expect.unreachable());
  const b=hub.open(async r=>{fast.push(r.probe);},()=>expect.unreachable());
  a.probe(9);
  hub.publish(sample(2),hub.mark());
  await advance(100);
  b.probe(8);
  hub.publish(sample(3),hub.mark());
  await advance(200);
  expect(slow).toEqual([9]);
  expect(fast).toEqual([0,8]);
  finish();
  await advance(1);
  expect(slow).toEqual([9,0]);
  hub.close();
});

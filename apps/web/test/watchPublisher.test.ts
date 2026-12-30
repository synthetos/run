import {expect,it,vi} from 'vitest';
import { watchMachine, watchPublisher } from '../src/machine-worker/pendant/watchPublisher.ts';
import type { MachineSession } from '@synthetos/machine';

it('publishes every gate transition and new receive time, ignoring clock age alone',async()=>{
  vi.useFakeTimers();
  try{
    let gate=0,posAge=0;
    const snapshot={live:{lastRxAt:0,posAt:0}};
    let emit!:()=>void;
    const session={snapshot,subscribe(fn:(value:typeof snapshot)=>void){
      emit=()=>fn(snapshot);
      return ()=>{};
    }} as unknown as MachineSession;
    const seen:number[]=[];
    const watch=watchMachine(session,()=>({gate,posAge}),s=>seen.push(s.gate),()=>expect.unreachable());
    await vi.advanceTimersByTimeAsync(0);
    for(const state of [1,2,3,4,5,0]){
      gate=state;
      emit();
      await vi.advanceTimersByTimeAsync(100);
    }
    posAge++;
    emit();
    await vi.advanceTimersByTimeAsync(110);
    expect(seen).toEqual([0,1,2,3,4,5,0]);
    snapshot.live={lastRxAt:1,posAt:0};
    emit();
    await vi.advanceTimersByTimeAsync(100);
    snapshot.live={lastRxAt:1,posAt:1};
    emit();
    await vi.advanceTimersByTimeAsync(100);
    expect(seen).toHaveLength(9);
    watch.close();
  }finally{vi.useRealTimers();}
});

it('starts at once, folds bursts into the latest value and heartbeats without Keeps',async()=>{
  vi.useFakeTimers();
  try{
    let value=0;
    const seen:number[]=[];
    const p=watchPublisher(async()=>{seen.push(value);},()=>{throw Error('unexpected');});
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([0]);
    for(let i=1;i<20;i++){
      value=i;
      p.changed();
      await vi.advanceTimersByTimeAsync(5);
    }
    expect(seen).toEqual([0]);
    await vi.advanceTimersByTimeAsync(5);
    expect(seen).toEqual([0,19]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen).toEqual([0,19,19]);
    p.close();
    p.changed();
    await vi.advanceTimersByTimeAsync(2000);
    expect(seen).toHaveLength(3);
  } finally {vi.useRealTimers();}
});

it('never overlaps sealing, skips missed slots and contains a failed publisher',async()=>{
  vi.useFakeTimers();
  try{
    let resolve!:()=>void;
    const pending=new Promise<void>(r=>{resolve=r;});
    const failure=vi.fn();
    let sent=0;
    const p=watchPublisher(async()=>{
      if(++sent===1) await pending;
      else throw Error('failed');
    },failure);
    await vi.advanceTimersByTimeAsync(1);
    p.changed();
    await vi.advanceTimersByTimeAsync(1500);
    expect(sent).toBe(1);
    resolve();
    await vi.advanceTimersByTimeAsync(1);
    expect(failure).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(3000);
    expect(sent).toBe(2);
  }finally{vi.useRealTimers();}
});

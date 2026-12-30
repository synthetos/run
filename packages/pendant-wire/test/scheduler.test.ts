import fixture from './fixtures/scheduler.json' with {type:'json'};
import {trace} from './scheduleTrace.ts';
import { it,expect } from 'vitest';
import { Scheduler } from '../src/scheduler.ts';
import { Inbound } from '../src/budgets.ts';
import { Sender } from '../src/frames.ts';
import vectors from './fixtures/pendant-v2.json' with {type:'json'};

const stop=(action:number,opId=action,target=0)=>({id:4,action,opId,target,machine:1});
const disarm={id:17,armId:1,reason:1};
const phone=()=>new Scheduler('phone',['direct','relay']);
const row=(id:number)=>vectors.valid.find(v=>v.value.id===id)?.value;

it('queued first sends share a first slot and a later new stop cannot postpone it',()=>{
  const s=phone();
  for(const action of [1,2]) s.offer('direct',stop(action),0);
  for(const action of [1,2]) expect(s.take('direct',0)?.records[0]?.action).toBe(action);
  expect(s.take('direct',0)).toBeNull();
  s.offer('direct',stop(4),99);
  expect(s.take('direct',99)?.records[0]?.action).toBe(4);
  expect(s.take('direct',100)?.records[0]?.action).toBe(1);
});

it('M51 starts a new Stop on both paths before ordinary sealing',async()=>{
  const s=phone();
  const order:number[]=[];
  const sender=new Sender(async (_iv,_aad,b)=>{order.push(Number(b[1]));return b;});
  s.offer('direct',{...row(16),id:16},0);
  s.offer('direct',stop(1),0);
  const ctx={from:'phone',features:5,axes:7};
  for(const path of ['direct','relay','direct'] as const) await s.sealNext(sender,path,0,ctx);
  expect(order).toEqual([4,4,16]);
});

it('M52-56 new stops bypass the full window and re-press retains the original ID',()=>{
  const s=phone();
  s.offer('direct',stop(1),0);
  for(let i=0;i<10;i++)expect(s.take('direct',i*100)?.records[0]?.opId).toBe(1);
  s.offer('direct',stop(4),910);
  expect(s.take('direct',910)?.records[0]?.opId).toBe(4);
  expect(s.offer('direct',stop(1,8),920)).toBe('repeat');
  expect(s.take('direct',1000)?.records[0]?.opId).toBe(1);
  expect(s.take('direct',1100)?.records[0]?.opId).toBe(4);
});

it('M65–67 seven first sends leave every repeat slot free, even under repeated presses',()=>{
  const s=phone();
  const paths=['direct','relay'] as const;
  for(const r of [stop(6),stop(5),disarm,stop(4),stop(3,3,1),stop(2),stop(1)]){
    expect(s.offer('direct',r,0)).toBe('queued');
    for(const path of paths)expect(s.take(path,0)?.records).toEqual([r]);
  }
  for(const path of paths){
    const actions=Array.from({length:49},(_,i)=>{
      s.offer(path,stop(1),100*(i+1)-1);
      const r=s.take(path,100*(i+1))?.records[0];
      return r?.action??r?.id??null;
    });
    expect(actions).toEqual(Array.from({length:7},()=>[1,2,3,4,17,5,6]).flat());
    expect(s.take(path,5000)).toBeNull();
  }
});

it('rotates all seven by oldest send and rank, replacing only a newer gesture',()=>{
  const s=phone();
  for(const r of [stop(6),stop(5),disarm,stop(4),stop(3,3,1),stop(2),stop(1)]){
    s.offer('direct',r,0);
    expect(s.take('direct',0)?.records).toEqual([r]);
  }
  for(const action of [1,2,3])expect(s.take('direct',action*100)?.records[0]?.action).toBe(action);
  s.offer('direct',stop(3,7,2),350);
  expect(s.take('direct',350)?.records[0]?.target).toBe(2);
  s.terminal(3);
  const ids=Array.from({length:7},(_,i)=>s.take('direct',1000+i*100)?.records[0]);
  expect(ids.map(r=>r?.opId??'d')).toEqual([4,'d',5,6,1,2,7]);
});

it('Disarm stays in rotation after 1s, stops at confirmation or 5s expiry',()=>{
  const s=phone();
  for(const r of [stop(1),stop(2),stop(4),disarm]){
    s.offer('direct',r,0);
    s.take('direct',0);
  }
  expect([100,200,300,400].map(t=>s.take('direct',t)?.records[0]?.id)).toEqual([4,4,4,17]);
  for(let t=500;t<1500;t+=100)s.take('direct',t);
  expect([1500,1600,1700,1800].map(t=>s.take('direct',t)?.records[0]?.id)).toContain(17);
  s.confirmDisarm(1);
  expect(s.take('direct',5000)).toBeNull();
});

it('quick releases and Pause repeats stay within the gate budget',()=>{
  const s=phone();
  const gate=new Inbound();
  let releases=0;
  s.offer('direct',stop(1),0);
  for(let t=0;t<1200;t+=20){
    if(t%120===60)s.offer('direct',stop(3,2+releases,1+releases),t);
    const next=s.take('direct',t);
    if(!next) continue;
    expect(gate.admit('rt',next.records[0]!,t)).toMatch(/^(new|copy)$/);
    if(next.records[0]?.action===3 && t%120===60) releases++;
  }
  expect(releases).toBe(10);
});

it('M57 skips late or buffered motion and replaces unsent samples',()=>{
  const s=phone();
  s.offer('direct',{id:2,probe:1},0);
  s.offer('direct',{id:2,probe:2},50);
  expect(s.take('direct',50)?.records[0]?.probe).toBe(2);
  s.offer('direct',{id:2,probe:3},100);
  expect(s.take('direct',150)).toBeNull();
  s.offer('direct',{id:2,probe:4},200);
  expect(s.take('direct',200,5)).toBeNull();
  expect(s.take('direct',201)).toBeNull();
});

it('M57 a path stall cannot resurrect an older Hold after sending its replacement',()=>{
  const s=phone();
  for(let probe=1;probe<=6;probe++)s.offer('direct',{id:2,probe},probe*50);
  expect(s.take('direct',301)?.records).toEqual([{id:2,probe:6}]);
  expect(s.take('direct',351)).toBeNull();
});

it('M58 pending commands never resend, ninth refused, queries wait for capacity',()=>{
  const s=phone();
  for(let i=1;i<=8;i++)expect(s.offer('direct',{id:18,cmdId:i},0)).toBe('queued');
  expect(s.offer('direct',{id:18,cmdId:9},0)).toBe('full');
  for(let i=1;i<=8;i++)expect(s.take('direct',0)?.records[0]?.cmdId).toBe(i);
  expect(s.offer('direct',{id:18,cmdId:1},1)).toBe('ignored');
  for(let i=1;i<=5;i++)s.offer('direct',{id:6,cmdId:i},1);
  expect(s.take('direct',1999)).toBeNull();
  for(const t of [2000,2000,3000,3000])expect(s.take('direct',t)?.records[0]?.id).toBe(6);
  expect(s.take('direct',4000)).toBeNull();
  s.result(1);
  expect(s.take('direct',4000)?.records[0]?.cmdId).toBe(5);
  expect(s.offer('direct',{id:18,cmdId:9},4000)).toBe('queued');
});

it('session FIFO is bounded and cannot block Stops',()=>{
  const s=phone();
  for(let i=0;i<8;i++)s.offer('relay',{id:35,probe:i},0);
  s.offer('direct',stop(1),0);
  expect(s.take('relay',0)?.records[0]?.id).toBe(4);
  expect(s.take('relay',0)?.records[0]?.probe).toBe(0);
  s.offer('relay',{id:35},0);
  expect(s.offer('relay',{id:35},0)).toBe('fault');
});

it('shares the schedule with Dart',()=>{
  for(const f of fixture){
    const actual=trace(f.side==='phone'?'phone':'pc',f.steps);
    expect(actual.map(x=>x&&typeof x==='object'?x.records.map(r=>r.opId??r.id):x)).toEqual(f.expect);
  }
});

it('caps candidates by negotiation, skips missing paths and stale requests',()=>{
  const s=phone();
  for(let i=0;i<21;i++)expect(s.offer('relay',{id:37,kind:3,negotiation:1},0)).toBe(i===20?'ignored':'queued');
  s.offer('direct',stop(3,4,4),0);
  expect(s.offer('direct',stop(3,3,3),0)).toBe('ignored');
  s.offer('direct',disarm,1);
  s.confirmDisarm(2);
  expect(s.offer('direct',{id:1},1)).toBe('ignored');
  const offline=new Scheduler('phone',[]);
  expect(offline.offer('direct',{id:1},1)).toBe('ignored');
  expect(offline.take('direct',1)).toBeNull();
});

it('filters impossible queries, drops unsent work on Disarm, and seals no empty frames',()=>{
  const s=phone();
  const ctx={from:'phone',features:1,axes:7};
  expect(s.sealNext(new Sender(async (_,a)=>a),'direct',0,ctx)).toBeNull();
  s.offer('direct',{id:5},0);
  expect(s.take('direct',0)).toBeNull();
  s.offer('direct',{id:1},0);
  expect(s.take('direct',0)?.records).toHaveLength(2);
  for(const cmdId of [1,2,3]){
    s.offer('direct',{id:16,cmdId},0);
    s.offer('direct',{id:6,cmdId},0);
    expect(s.offer('direct',{id:6,cmdId},0)).toBe('ignored');
  }
  s.take('direct',0);
  s.take('direct',0);
  s.take('direct',2000);
  s.take('direct',2000);
  s.offer('direct',{id:16,cmdId:4},2001);
  s.offer('direct',disarm,2001);
  s.confirmDisarm(1);
  expect(s.take('direct',5000)).toBeNull();
  expect(s.offer('direct',{id:6,cmdId:4},5000)).toBe('ignored');
});

it('PC ack priority, stream coalescing and FIFO',()=>{
  const s=new Scheduler('pc',['direct']);
  s.offer('direct',{id:65,seq:1},0);
  s.offer('direct',{id:65,seq:2},1);
  s.offer('direct',{id:67,cmdId:1},1);
  for(let i=1;i<=11;i++)s.offer('direct',{id:66,opId:i,phase:1},1);
  for(let i=11;i>=2;i--)expect(s.take('direct',1)?.records[0]?.opId).toBe(i);
  expect(s.take('direct',1)?.records[0]?.cmdId).toBe(1);
  expect(s.take('direct',1)?.records[0]?.seq).toBe(2);
  expect(s.take('direct',1001)?.records[0]?.opId).toBe(1);
});

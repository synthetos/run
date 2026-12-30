import fixture from './support/pendantTrace.json' with {type:'json'};
import {exportTrace} from './support/referenceTrace.ts';
import { expect,it } from 'vitest';
import { Pendant } from './support/reference.ts';
import { Timeline } from './support/timeline.ts';
import { Link } from './support/link.ts';
import { SimStore } from './support/simStore.ts';

const ids=(p:Pendant)=>p.trace.map(f=>f.id);
function ready(){
 const sim=new Timeline(713);
 const p=new Pendant(sim);
 p.sample();
 p.view.tick(1,1,[0,1]);
 p.view.info(1,7,1);
 p.status(1,1);
 p.arm.command(16);
 p.arm.result(1,1);
 return {p,sim};
}

it('Q1 Q2 Q7 requires a fresh press on pad, retires on second pointer, refusal or stale tick',()=>{
 const {p,sim}=ready();
 p.down(1,'outside');
 sim.advance(50);p.sample();
 expect(ids(p)).not.toContain(2);
 p.up(1);
 p.down(2,'pad');
 sim.advance(50);p.sample();
 p.down(3,'pad');
 p.up(3);
 sim.advance(50);p.sample();
 p.up(2);
 p.down(4,'pad');
 p.ended(2);
 sim.advance(50);p.sample();
 p.up(4);p.down(5,'pad');
 sim.advance(51);p.sample();
 p.view.tick(2,5,[0,1]);
 sim.advance(50);p.sample();
 expect(ids(p).filter(i=>i===2)).toHaveLength(1);
 expect(p.motion.active).toBeNull();
});

it('Q2 no renewal across 30 seconds with fresh ticks',()=>{
 const {p,sim}=ready();
 p.down(1,'pad');
 for(let i=1;i<=601;i++){
   sim.advance(50);p.sample();p.view.tick(i+1,i+1,[0,1]);
 }
 expect(ids(p).filter(i=>i===2)).toHaveLength(599);
 expect(p.motion.active).toBeNull();
});

it('Q3 both paths immediately, lost through partition, alarm at 1s, expire at 5s',()=>{
 const {p,sim}=ready();
 const received:number[]=[];
 const link=new Link(sim,'radio','pc',b=>received.push(Number(b[1])));
 link.partition(true,'lose');
 p.stop(1);
 expect(p.trace.slice(-2).map(f=>f.path)).toEqual(['direct','relay']);
 for(let i=0;i<51;i++){
   for(const frame of p.trace.filter(f=>f.ms===i*100&&f.id===4))link.send(Uint8Array.from(frame.bytes));
   sim.advance(100);p.pump();
   if(i===9)expect(p.stops.failed(1,p.ms)).toBe(true);
 }
 expect(received).toEqual([]);
 expect(ids(p).filter(i=>i===4)).toHaveLength(100);
});

it('Q4 Q6 lost Arm permits one query and no motion, then Disarm',()=>{
 const p=new Pendant(new Timeline(42));
 p.sample();p.view.tick(1,1,[0,1]);p.view.info(1,7,1);p.status(1,1);
 p.arm.command(16);
 for(let i=0;i<8;i++){
   p.sim.advance(1000);p.arm.command(18);p.down(i,'pad');p.sample();p.up(i);
 }
 expect(ids(p).filter(i=>[16,18,6,2].includes(i))).toEqual([16,6]);
 expect(p.arm.mode).toBe('disarming');
});

it('Q5 Q10 invalid state cannot yield a number or end disarming',()=>{
 const {p,sim}=ready();
 sim.advance(100);
 p.status(2,2,1,15);
 expect(p.view.age(p.ms)).toBe(117);
 p.arm.disarm();
 p.view.info(1,3,2);
 p.status(3,0,1,10);
 expect(p.view.waiting).toBe(true);
 expect(p.view.age(p.ms)).toBeNull();
 expect(p.arm.mode).toBe('disarming');
 p.view.info(1,7,3);p.status(2,1);
 expect(p.arm.mode).toBe('disarming');
 p.status(4,0);
 expect(p.arm.mode).toBe('idle');
});

it('Q8 only verified durable n allows Hello, even across crash points',()=>{
 for(const crash of ['before','after','null','ok'] as const){
  const sim=new Timeline(0);
  const store=new SimStore(sim);
  const p=new Pendant(sim);
  store.nullReadback(crash==='null');
  p.hello(store,257,crash==='before'||crash==='after'?crash:undefined);
  expect(p.trace).toEqual([]);
  sim.advance(2);
  expect(ids(p)).toEqual(crash==='ok'?[35]:[]);
 }
});

it('exports stable timed records for a Dart oracle',()=>{
 expect(exportTrace(fixture.seed,fixture.steps)).toEqual(fixture);
 expect(()=>exportTrace(0,[[0,'unknown']])).toThrow(RangeError);
});

it('replays extra gestures, stop receipts and rejects impossible scenario commands',()=>{
 const trace=exportTrace(1,[[0,'turn',1],[0,'wheel',1],[0,'stop',1],[10,'ack',1,2],[100,'close']]);
 expect(trace.records.map(r=>r.id)).toEqual([4,4,36]);
 expect(()=>exportTrace(1,[[0,'command',9]])).toThrow(RangeError);
 const {p}=ready();
 p.up(77);p.ended(9);p.arm.queried(77);p.sample();
 expect(()=>p.send({id:36,reason:0})).toThrow('invalid reference record');
});

it('Q2 wheel counts wrap, override ends motion, closing is final',()=>{
 const {p,sim}=ready();
 p.down(1,'wheel');p.motion.turn(-1);
 sim.advance(50);p.sample();
 expect(p.motion.active?.count).toBe(4294967295);
 sim.advance(50);p.sample(95);
 expect(p.motion.active).toBeNull();
 expect(ids(p)).toContain(5);
 p.arm.command(19);p.arm.command(21);
 p.arm.close();p.arm.close();p.sample();p.pump();p.stop(1);
 expect(p.arm.outcome).toBe('unknown');
 expect(ids(p).at(-1)).toBe(36);
});

it('Q3 duplicate press, replacement and late or terminal acknowledgements',()=>{
 const {p,sim}=ready();
 p.stop(4,1);p.stop(4,1);p.stop(4,2);
 p.stops.ack(1,4);p.stops.ack(2,1);
 sim.advance(100);p.pump();
 expect(ids(p).filter(i=>i===4)).toHaveLength(6);
 p.stops.ack(2,2);p.stops.ack(2,4);
 expect(p.stops.failed(4,2000)).toBe(false);
 p.stop(1);p.stops.ack(3,6);
 expect(p.stops.failed(1,p.ms)).toBe(true);
 p.stop(1);p.stops.ack(4,4);
 expect(p.stops.failed(1,p.ms)).toBe(true);
});

it('Q5 missing, invalid, saturated and suspended position ages',()=>{
 const {p}=ready();
 p.status(2,2,5);expect(p.view.age(0)).toBeNull();
 p.status(3,2,1,65535);expect(p.view.age(0)).toBeNull();
 p.snapshot({seq:4,gate:2,probe:1,posAge:1,valid:1,machine:1,x:0,y:1,z:0});
 expect(p.view.age(0)).toBeNull();
 p.view.info(1,7,1);p.view.tick(2,9,[0,1]);p.view.tick(1,1,[0,1]);
 p.arm.suspend();expect(p.view.age(0)).toBeNull();
});

it('Q6 watch-only, pending, refused, unknown and gate-authorized states',()=>{
 const watch=new Pendant(new Timeline(1),false);
 watch.arm.command(16);watch.stop(2);watch.stop(1);watch.stop(4);watch.arm.disarm();
 expect(ids(watch)).toEqual([4,4,4,4]);
 const {p,sim}=ready();
 p.status(2,1);p.arm.command(16);p.arm.result(2,5);
 expect(p.arm.mode).toBe('arming');
 p.arm.result(2,2);expect(p.arm.mode).toBe('idle');
 p.arm.command(16);p.status(3,3);expect(p.arm.mode).toBe('armed');
 p.arm.result(3,2);
 for(let i=0;i<9;i++)p.arm.command(18);
 expect(p.arm.outcome).toBe('refused');
 sim.advance(1100);p.arm.command(18);
 p.arm.result(4,6);expect(p.arm.mode).toBe('armed');
 p.arm.disarm();p.status(4,1);
});

it('Q6 Signal and query rules apply through arming, waiting and disarming',()=>{
 const {p,sim}=ready();
 const signal={id:37,negotiation:1,kind:4,part:0,parts:1,length:0,text:''};
 p.send(signal);
 p.status(2,1);
 p.send(signal);
 p.arm.command(16);p.send(signal);
 p.arm.result(2,6);
 p.send(signal);
 p.status(3,1);
 p.view.info(2,7,2);
 p.status(4,2);
 p.arm.command(16);p.down(3,'wheel');
 sim.advance(50);p.sample();
 expect(ids(p).filter(i=>i===37)).toHaveLength(3);
 expect(ids(p).filter(i=>i===16)).toHaveLength(2);
 expect(p.motion.active).toBeNull();
 expect(p.view.waiting).toBe(true);
});

it('M56 re-press keeps its operation and consumes no identity',()=>{
 const {p,sim}=ready();
 p.stop(1);p.stop(1);sim.advance(100);p.pump();p.stop(4);
 const ops=p.trace.filter(f=>f.id===4&&f.path==='direct').map(f=>f.bytes[2]);
 expect(ops).toEqual([1,1,2]);
});

it('M62–64 arming permits recovery traffic, rejects motion and fences an unknown Arm',()=>{
 const sim=new Timeline(14);
 const p=new Pendant(sim);
 p.sample();p.view.tick(1,1,[0,1]);p.view.info(1,7,1);p.status(1,1);
 p.arm.command(16);
 sim.advance(50);p.down(1,'pad');p.sample(90);p.arm.command(18);
 p.send({id:37,negotiation:1,kind:4,part:0,parts:1,length:0,text:''});
 sim.advance(1950);p.sample();
 expect(ids(p)).toEqual([1,16,1,37,6,1]);
 p.view.tick(2,3,[0,2]);
 p.arm.result(1,6);p.arm.command(16);
 expect(ids(p).slice(6)).toEqual([17,17]);
 expect(p.trace.at(-1)?.bytes.slice(2,6)).toEqual([1,0,0,0]);
 p.status(2,1);p.arm.command(16);
 expect(ids(p).at(-1)).toBe(16);
});

it('Q9 disarming permits stops and close only, keeps rotating until a passing newer gate',()=>{
 const {p,sim}=ready();
 p.arm.disarm();p.stop(1);
 const at=p.trace.length;
 for(let i=1;i<=20;i++){
  sim.advance(100);p.down(i,'pad');p.arm.command(18);p.sample();p.up(i);
 }
 expect(new Set(ids(p).slice(at))).toEqual(new Set([4,17]));
 expect(p.trace.some(f=>f.id===17&&f.ms>1000)).toBe(true);
 p.arm.close();
 expect(ids(p).at(-1)).toBe(36);
});

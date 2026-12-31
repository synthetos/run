import {expect,it,vi} from 'vitest';
import {JOBS_RELEASE_NO_FI,writes} from './jobHarness.ts';
import {BUILD_450_02,PROBE_EEPROM} from './probeHarness.ts';
import {harness} from './sessionHarness.ts';
import {PORT} from './simTransport.ts';

const owner={pendantId:'a',n:1,gesture:7};
async function start(extraMs:number,fromMs=3000,rxm:0|1=0){
  const fb=450.09;
  const h=harness('en',{
    device:{start:'ready',rxm,build:{...BUILD_450_02,fb},eeprom:{...PROBE_EEPROM,xfr:500,jv:3}},
    session:{release:JOBS_RELEASE_NO_FI,manifest:{environment:'staging',builds:[
      {channel:'bench',dialect:'tinyg-en',fb,fbs:null,commit:'e'.repeat(40),note:'test'},
    ]}},
    faults:{faults:[{kind:'latency',direction:'toHost',fromMs,toMs:6000,extraMs}]},
  });
  void h.session.connect(PORT);
  await h.run(3000);
  const port=h.transports.at(-1)!;
  const send=port.writeLine.bind(port);
  const trace:{count:number;owed:number;travel:boolean}[]=[];
  port.writeLine=bytes=>{
    const s=h.session.state;
    trace.push({count:s.motion?.jog?.phone?.count ?? 0,owed:s.expected.filter(e=>e.token==='gc').length,
      travel:new TextDecoder().decode(bytes).includes('G91 G1')});
    return send(bytes);
  };
  const pulse=h.session.watchPage();
  const epoch=h.session.snapshot.epoch;
  pulse(epoch,1,true);
  const renew=()=>h.session.request({intent:'jog',renew:true,owner,until:h.clock.now()+250});
  expect(h.session.request({intent:'jog',owner,axes:{x:1},distanceMm:null,feed:500,until:3250}).allowed).toBe(true);
  pulse(epoch,2,false);
  for(let i=0;i<600 && h.device.snapshot().plannerAvailable===32;i++){
    if(i%50===0 && !renew().allowed) break;
    await h.run(1);
  }

  return {h,renew,trace};
}

it.each([10,20])('fits a second piece inside the 50 ms wait at added latency %i',async extra=>{
  const {h,renew}=await start(extra);
  expect(h.device.snapshot().plannerAvailable).toBe(31);
  await h.run(45);
  const lines=writes(h);
  const first=lines.findIndex(w=>w.includes('G91 G1'));
  expect(lines.slice(first,first+2)).toEqual(Array(2).fill('G21 G91 G1 X0.4166 F500'));
  expect(h.device.snapshot().position[0]).toBeGreaterThan(0);
  let low=Infinity;
  for(let i=0;i<2000;i++){
    if(i%50===0) expect(renew().allowed).toBe(true);
    await h.run(1);
    low=Math.min(low,h.device.snapshot().velocity);
    expect(h.device.snapshot().plannerAvailable).toBeGreaterThanOrEqual(27);
  }
  expect(low).toBeGreaterThanOrEqual(400);
  expect(h.device.snapshot().velocity).toBeCloseTo(500);
  const mark=writes(h).length;
  const before=h.device.snapshot().position[0]!;
  h.session.request({intent:'feedhold',release:true,owner});
  await h.run(3000);
  expect(h.device.snapshot().position[0]!-before).toBeLessThanOrEqual(500*565/60000);
  const after=writes(h).slice(mark);
  expect(after.filter(line=>line==='!')).toHaveLength(2);
  expect(after.slice(after.indexOf('%')+1)).not.toContain('!');
  expect(after.join(' ')).not.toContain('G91 G1');
  expect(after.join(' ')).toContain('G90');
});

it.each([10,20,35])('drains inside the horizon after timers stop, delay %i',async extra=>{
  const {h}=await start(extra);
  await h.run(180);
  const at=h.device.snapshot().position[0]!;
  const mark=writes(h).length;
  vi.spyOn(h.clock,'now').mockReturnValue(h.clock.now()+3000);
  const moved=h.device.snapshot().position[0]!-at;
  if(extra<35) expect(moved).toBeGreaterThan(0);
  expect(moved).toBeLessThanOrEqual(500*250/60000);
  expect(writes(h).slice(mark)).toEqual([]);
});
it.each([35,45])('refuses unsustainable serial latency %i before travel',async extra=>{
  const {h}=await start(extra);
  expect(writes(h).join(' ')).not.toContain('G91 G1');
  expect(h.device.snapshot().position[0]).toBe(0);
});
it.each([0,15,35])('writes two before the first reply and drains both before polling, delay %i',async extra=>{
  // Delay begins during the rest poll so even 35 ms reaches travel.
  const {h,renew,trace}=await start(extra,3035,1);

  const transport=h.transports.at(-1)!;
  const decode=new TextDecoder();
  const events=transport.events;
  const first=events.findIndex(e=>e.dir==='w' && decode.decode(e.bytes).includes('G91 G1'));
  expect(events[first+1]?.dir).toBe('w');
  expect(decode.decode(events[first+1]!.bytes)).toContain('G91 G1');
  expect(first).toBeGreaterThanOrEqual(0);
  let lastCount=0;
  for(let i=0;i<1000;i++){
    if(i%50===0) expect(renew().allowed).toBe(true);
    await h.run(1);
    const s=h.session.state;
    const owed=s.expected.filter(e=>e.token==='gc').length;
    expect(owed).toBeLessThanOrEqual(2);
    if(owed) expect(s.queue.some(e=>e.purpose==='poll')).toBe(false);
    if (!s.motion?.jog?.phone) {
      expect(extra).toBe(35);
      expect(s.motion?.phoneRefusal).toBe('late');
      break;
    }
    lastCount=Math.max(lastCount,s.motion.jog.phone.count);
    expect(s.motion.jog.phone.count).toBeLessThanOrEqual(5);
    expect(h.device.snapshot().plannerAvailable).toBeGreaterThanOrEqual(27);
  }
  expect(lastCount).toBe(5);
  for(const {count,owed,travel} of trace){
    expect(count).toBeLessThanOrEqual(5);
    expect(owed).toBeLessThanOrEqual(travel?1:0);
    if(travel) expect(count).toBeGreaterThanOrEqual(owed+1);
  }
});

it.each(['feedhold','stopJob'] as const)('stops both pieces with %s and never repeats after flush',async intent=>{
  const {h}=await start(15);
  expect(h.session.state.expected.filter(e=>e.token==='gc')).toHaveLength(2);
  const mark=writes(h).length;
  h.session.request(intent==='feedhold'?{intent:'feedhold'}:{intent:'stopJob'});
  await h.run(3000);
  const after=writes(h).slice(mark);
  expect(after.slice(0,2)).toEqual(['!','!']);
  expect(after).toContain('%');
  expect(after.slice(after.indexOf('%')+1)).not.toContain('!');
  expect(after.join(' ')).not.toContain('G91 G1');
});

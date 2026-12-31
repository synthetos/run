import {expect,it,vi} from 'vitest';
import {JOBS_RELEASE_NO_FI,writes} from './jobHarness.ts';
import {BUILD_450_02,PROBE_EEPROM} from './probeHarness.ts';
import {harness} from './sessionHarness.ts';
import {PORT} from './simTransport.ts';

const owner={pendantId:'a',n:1,gesture:7};
async function start(extraMs:number){
  const fb=450.08;
  const h=harness('en',{
    device:{start:'ready',rxm:0,build:{...BUILD_450_02,fb},eeprom:{...PROBE_EEPROM,xfr:500,jv:3}},
    session:{release:JOBS_RELEASE_NO_FI,manifest:{environment:'staging',builds:[
      {channel:'bench',dialect:'tinyg-en',fb,fbs:null,commit:'e'.repeat(40),note:'test'},
    ]}},
    faults:{faults:[{kind:'latency',direction:'toHost',fromMs:3000,toMs:6000,extraMs}]},
  });
  void h.session.connect(PORT);
  await h.run(3000);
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

  return {h,renew};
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

it('the board drains within the horizon if the worker never schedules again',async()=>{
  const {h}=await start(10);
  await h.run(180);
  const at=h.device.snapshot().position[0]!;
  const mark=writes(h).length;
  vi.spyOn(h.clock,'now').mockReturnValue(h.clock.now()+3000);
  const moved=h.device.snapshot().position[0]!-at;
  expect(moved).toBeGreaterThan(0);
  expect(moved).toBeLessThanOrEqual(500*250/60000);
  expect(writes(h).slice(mark)).toEqual([]);
});
it.each([30,45])('refuses unsustainable serial latency %i before travel',async extra=>{
  const {h}=await start(extra);
  expect(writes(h).join(' ')).not.toContain('G91 G1');
  expect(h.device.snapshot().position[0]).toBe(0);
});

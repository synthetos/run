import {expect,it} from 'vitest';
import {droView,lagThresholds,type SessionSnapshot} from '@synthetos/machine';
import {jobHarness,runUntil,start} from '../../../packages/machine/test/jobHarness.ts';
import {probeHarness} from '../../../packages/machine/test/probeHarness.ts';
import {sessionSettings} from '../../../packages/machine/src/session/settingWrite.ts';
import {pack,unpack} from '../../../packages/pendant-wire/src/packing.ts';
import {reportSource} from '../src/pendant/report.ts';
import type {LiveView} from '../src/workspace/model.ts';

type Board=Awaited<ReturnType<typeof jobHarness>>;
const jog={intent:'jog',axes:{x:1},distanceMm:6,feed:600} as const;
async function wire(h:Board,snapshot:SessionSnapshot=h.session.snapshot){
  const now=h.clock.now();
  const settings=sessionSettings('tinyg-en',h.session.state.values);
  const view={message:{snapshot,observer:false,lag:lagThresholds(snapshot),dro:droView(snapshot,now)},
    readout:{settings,phase:{kind:'match'}},now,receivedAt:now,staleSince:null} as unknown as LiveView;
  const sample=(await reportSource(id=>id)(view,'Mill',snapshot.identity!.id!,now))!;
  const ctx={from:'pc',channel:'relay',features:0,axes:sample.info.axes} as const;
  return unpack(ctx,pack(ctx,[sample.status])!)![0]!['state'];
}

it.each(['jog','stop','stopJob','pause','home','M0','M1'])('sends the EN rest state after %s',async kind=>{
  const h=await probeHarness({eeprom:{zsn:0,zsx:1,zsv:600,ztm:10,ztn:0,zlb:2}});
  h.session.read(['x','y','z']);
  await h.run(500);
  if(kind==='home'){
    expect(h.session.request({intent:'home',axes:['z']})).toEqual({allowed:true});
    await h.run(10000);
    expect(h.session.snapshot.notices.homedAxes).toContain('z');
  }else if(kind.startsWith('M')){
    if(kind==='M1') h.device.settings.setRam('os',1);
    await start(h,'G21 G90\nG1 X2 F600\n'+kind+'\nG1 X3\nM30');
    expect(await runUntil(h,()=>kind==='M1'?h.session.snapshot.live.hold===6:
      h.session.snapshot.job?.phase==='programStop',3000)).toBe(true);
  }else{
    const hold={...jog,distanceMm:null,owner:'workspace',holdId:'a'} as const;
    expect(h.session.request(kind==='stop'?hold:jog)).toEqual({allowed:true});
    await h.run(150);
    if(kind==='stop') expect(h.session.request({intent:'feedhold',release:true}).allowed).toBe(true);
    if(kind==='stopJob') expect(h.session.stopJob().allowed).toBe(true);
    if(kind==='pause') expect(h.session.feedhold().allowed).toBe(true);
    await h.run(2000);
  }
  const paused=kind.startsWith('M') || kind==='pause';
  expect(await wire(h)).toBe(paused?4:2);
});

it('does not infer idle for a different board, a hold, motion, an active job or stale data',async()=>{
  const h=await jobHarness();
  h.session.read(['x','y','z']);
  await h.run(500);
  expect(h.session.request(jog).allowed).toBe(true);
  await h.run(2000);
  const s=h.session.snapshot;
  expect(s.live).toMatchObject({stat:3,hold:0,vel:0});
  for(const live of [{hold:6},{vel:12}]) expect(await wire(h,{...s,live:{...s.live,...live}})).toBe(4);
  expect(await wire(h,{...s,classification:null})).toBe(4);
  for(const overlay of ['STALE','LOST'] as const) expect(await wire(h,{...s,overlays:[overlay]})).toBe(11);
  await start(h,'G21 G90\nG1 X2 F600\nM0\nG1 X3\nM30');
  expect(await runUntil(h,()=>h.session.snapshot.job?.phase==='programStop')).toBe(true);
  expect(await wire(h,{...s,job:h.session.snapshot.job})).toBe(4);
});

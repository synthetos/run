import {MachineWorkerHost} from '../src/machine-worker/host.ts';
import {createTransportSource} from '../src/machine-worker/transport.ts';
import {expect,it,vi} from 'vitest';
import {PHASE_2_RELEASE,withSettingsWrites} from '@synthetos/safety';
import {harness} from '../../../packages/machine/test/sessionHarness.ts';
import {PORT} from '../../../packages/machine/test/simTransport.ts';
import {holdLimits,pendantReads,measured} from '../src/machine-worker/pendant/limits.ts';

async function fixture(known=true,fb=450.08){
  const build={fb,fv:0.97,hv:8,layout:10003};
  const h=harness('en',{device:{build},session:{
    manifest:{environment:'staging',builds:[{channel:'bench',dialect:'tinyg-en',fb:build.fb,
      fbs:null,commit:'e'.repeat(40),note:'test'}]},
    release:withSettingsWrites(PHASE_2_RELEASE,'staging'),
  }});
  // The EN model defaults to zero jerk. Explicit values stand in for a configured board.
  if(known) for(const axis of ['x','y','z']) h.device.settings.setRam(axis+'jm',20);
  const read=vi.spyOn(h.session,'read');
  const limits=pendantReads(h.session);
  void h.session.connect(PORT);
  expect(limits.forAxes(['x'])).toEqual({reason:17});
  await h.run(3500);
  return {h,read,limits};
}

it('reads a complete 450.08 sample once and invalidates every axis on a settings write',async()=>{
  const {h,read,limits}=await fixture();
  expect(read.mock.calls).toEqual([[['unit','x','y','z']]]);
  expect(limits.forAxes(['x','z'])).toEqual({jm:20,vm:800,fr:800});
  expect(h.session.writeSetting('xvm',500).allowed).toBe(true);
  expect(limits.forAxes(['z'])).toEqual({reason:17});
  await h.run(1000);
  expect(h.session.snapshot.settingWrite?.outcome).toBe('verified');
  expect(read).toHaveBeenCalledTimes(2);
  expect(limits.forAxes(['x','y'])).toEqual({jm:20,vm:500,fr:800});
  expect(limits.forAxes(['z'])).toEqual({jm:20,vm:800,fr:800});
  void h.session.disconnect();
  await h.run(200);
  expect(limits.forAxes(['x'])).toEqual({reason:17});
});

it('uses the lowest positive limits only from requested axes and refuses missing evidence',()=>{
  const values={xjm:50,xvm:250,xfr:750,yjm:20,yvm:900,yfr:400};
  expect(holdLimits(values,['x','y'])).toEqual({jm:20,vm:250,fr:400});
  expect(holdLimits(values,[])).toEqual({reason:17});
  expect(holdLimits(values,['z'])).toEqual({reason:17});
  for(const token of ['xjm','xvm','xfr']){
    for(const bad of [0,NaN,-1,Infinity,undefined]){
      expect(holdLimits({...values,[token]:bad},['x'])).toEqual({reason:17});
    }
  }
});
it('refuses Hold when the EN model supplies zero jerk',async()=>{
  const {limits}=await fixture(false);
  expect(limits.forAxes(['x'])).toEqual({reason:17});
});

it('rejects inch values and incomplete group replies even with earlier successful reads',async()=>{
  const {h}=await fixture();
  const state=h.session.state;
  const {values}=state;
  const inch={...values,unit:{...values['unit']!,value:0}};
  expect(holdLimits(measured(state,{}),['x'])).toMatchObject({jm:20});
  expect(measured({...state,values:inch},{})).toEqual({});
  for(const key of ['unit','x','y','z']){
    expect(measured(state,{[key]:values[key]!})).toEqual({});
    expect(measured({...state,values:{...values,[key]:{...values[key]!,status:2}}},{})).toEqual({});
  }
});
it('only installs the read observer on the staging workspace host',()=>{
  const create=(origin:string)=>new MachineWorkerHost(createTransportSource(),undefined,{}, {file:null,origin});
  expect(create('https://staging.run.synthetos.com').pendantLimits?.forAxes(['y'])).toEqual({reason:17});
  for(const origin of ['https://run.synthetos.com','http://localhost','https://invalid.example']){
    expect(create(origin).pendantLimits).toBeUndefined();
  }
});
it('rejects raw jerk units even when another axis has a plausible lower jerk',()=>{
  const values={xjm:100000,xvm:500,xfr:400,yjm:20,yvm:500,yfr:400};
  expect(holdLimits(values,['x'])).toMatchObject({jm:100000});
  for(const xjm of [100001,20000000]){
    expect(holdLimits({...values,xjm},['x','y'])).toEqual({reason:17});
  }
});

it.each([450.06,450.07])('requires at least 450.07 for a full EN build (%s)',async fb=>{
  const {h,limits,read}=await fixture(true,fb);
  expect(h.session.state.classification?.mode).toBe('full');
  expect(read).toHaveBeenCalledTimes(fb===450.07?1:0);
  expect(limits.forAxes(['x'])).toEqual(fb===450.07?{jm:20,vm:800,fr:800}:{reason:17});
});

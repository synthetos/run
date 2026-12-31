import {environmentText} from '../src/report/collect.ts';
import {expect,it,vi} from 'vitest';
import {DEFAULT_TIMINGS} from '@synthetos/machine';
import {encode} from '../../../packages/pendant-wire/src/index.ts';
import {reportSource} from '../src/pendant/report.ts';
import type {LiveView} from '../src/workspace/model.ts';

import {idleReport,heldReports} from './qr/idleReport.ts';

it('encodes a stationary 450.08 using the watchdog even when the display never ages',async()=>{
  const {sample,lag,silence,oldest}=await idleReport();
  expect(oldest).toBeLessThan(1200);
  expect(lag.redMs).toBe(Infinity);
  expect(sample?.info).toMatchObject({lagMs:silence*0.8,staleMs:silence});
  expect(encode('pc',sample!.info,sample!.info.axes)).not.toBeNull();
  expect(encode('pc',sample!.status,sample!.info.axes)).not.toBeNull();
});

it('holds a 450.08 job across two silent watchdog cycles',async()=>{
  const reports=await heldReports();
  expect(reports).toHaveLength(80);
  expect(reports.every(r=>r?.status.state===4 && (r.status.valid&1)===1)).toBe(true);
  expect(reports.filter(r=>r!.status.posAge>2500).length).toBeGreaterThan(4);
  for(const sample of reports){
    expect(sample!.info).toMatchObject({lagMs:3000,staleMs:3000+DEFAULT_TIMINGS.staleAfterMs});
    expect(encode('pc',sample!.status,sample!.info.axes)).not.toBeNull();
  }
});

const lockFor=(board:string)=>'synthetos-machine:'+board;
function view(board='one',phase='running'){
  return {
    readout:{settings:{xam:1,yam:1,zam:0,aam:1},phase:{kind:'match'}},
    staleSince:null,receivedAt:50,now:100,
    message:{
      observer:false,revision:83,jobRun:['done','stopped','failed'].includes(phase)?0:123,lag:{amberMs:2400,redMs:3000},
      dro:{marker:{units:'mm',ageMs:7,lag:'fresh',x:3,y:5,z:9}},
      snapshot:{
        epoch:1,link:{silenceMs:3000},identity:{id:board},base:'IDLE_UNHOMED',overlays:[],motion:null,
        live:{machineClass:'running',vel:320},
        job:{stoppedAt:null,startedAt:20,phase,total:4,executing:{n:1,line:13},name:'private.nc'},
      },
    },
  } as unknown as LiveView;
}

it('publishes only the named machine, board axes, position and active job',async()=>{
  const read=reportSource(lockFor);
  const a=await read(view(),'Shop','synthetos-machine:one',100);
  expect(a?.info).toMatchObject({axes:3,name:'Shop',lagMs:2400,staleMs:3000});
  expect(a?.status).toMatchObject({state:3,progress:2500,x:3000,y:5000,z:0,posAge:57});
  expect(a?.status.jobRun).toBe(123);
  expect(a?.status.revision).toBe(83);
  expect(a!.status.valid&128).toBe(128);
  expect(a?.status.jobRun).toBeGreaterThan(0);
  expect(a?.jobName).toBe('private.nc');
  expect(JSON.stringify([a?.status,a?.info])).not.toContain('private');
  expect(encode('pc',{...a!.info,seq:1},3)).not.toBeNull();
  expect(encode('pc',{...a!.status,seq:1},3)).not.toBeNull();
  const paused=await read(view('one','paused'),'Shop','synthetos-machine:one',110);
  expect(paused!.status.jobRun).toBe(a!.status.jobRun);
  expect(paused!.status.state).toBe(4);
  const stopped=await read(view('one','stopped'),'Shop','synthetos-machine:one',115);
  expect(stopped!.status.jobRun).toBe(0);
  expect(stopped!.status.valid & 8).toBe(0);
  const other=await read(view('two'),'Mill','synthetos-machine:two',120);
  expect(other!.info.machine).not.toBe(a!.info.machine);
  expect(other!.status.machine).toBe(other!.info.machine);
});

it('withholds machine information on unknown axes, port loss and mismatched ownership',async()=>{
  const read=reportSource(lockFor);
  const sample=view();
  const lock='synthetos-machine:one';
  expect(await read(sample,'Shop','synthetos-machine:two',100)).toBeNull();
  expect(await read({...sample,message:null},'Shop',lock,100)).toBeNull();
  expect(await read({...sample,readout:{...sample.readout,settings:{}}},'Shop',lock,100)).toBeNull();
  const stale=await read({...sample,staleSince:1},'Shop',lock,100);
  expect(stale?.status).toMatchObject({valid:0,x:0,y:0,z:0});
  expect(encode('pc',stale!.status,3)).not.toBeNull();
  const late=await read(sample,'Shop',lock,4100);
  expect(late!.status.valid & 1).toBe(0);
});

it('uses the latest mark and invalidates the old report on port loss',async()=>{
  const {watchFeed}=await import('../src/pendant/watchFeed.ts');
  const {signal}=await import('@preact/signals');
  const current=signal(view());
  const target=new EventTarget();
  const sent:unknown[]=[];
  const worker=Object.assign(target,{postMessage:(data:unknown)=>sent.push(data)});
  const stop=watchFeed({view:current,machine:signal({name:'Shop'}),
    locks:signal({own:['synthetos-machine:one']})},lockFor)(worker as unknown as Worker);
  target.dispatchEvent(new MessageEvent('message',{data:{mark:5}}));
  await vi.waitFor(()=>expect(sent.length).toBe(1));
  expect(sent).toMatchObject([{mark:5,sample:{info:{name:'Shop'}}}]);
  current.value={...current.peek(),message:null};
  await vi.waitFor(()=>expect(sent.at(-1)).toEqual({mark:5,sample:null}));
  stop();
  target.dispatchEvent(new MessageEvent('message',{data:{mark:6}}));
  await Promise.resolve();
  expect(sent).toHaveLength(2);
});
it('passes the name to the worker and keeps it out of diagnostics',async()=>{
  const read=reportSource(lockFor);
  const live=view();
  const sample=()=>read(live,null,lockFor('one'),100);
  const job=live.message!.snapshot.job!;
  Object.assign(job,{name:'private/\u0001'+'é'.repeat(31)+'猫.nc'});
  const next=await sample();
  expect(next?.jobName).toBe(job.name);
  expect(environmentText({version:'1',sha:'',channel:'bench',userAgent:'',view:'watch',
    snapshot:live.message!.snapshot})).not.toContain('é');

});
it.each([['done',1],['stopped',2],['failed',3]] as const)('reports %s only for a known run',async(phase,arg)=>{
  const read=reportSource(lockFor);
  const sample=(v:LiveView)=>read(v,null,lockFor('one'),100);
  const terminal=view('one',phase);
  expect((await sample(terminal))?.ended).toBeNull();
  const current=await sample(view());
  const end={jobRun:123,arg};
  expect(current?.status.jobRun).toBe(end.jobRun);
  expect((await sample(terminal))?.ended).toEqual(end);
  expect((await sample(terminal))?.ended).toEqual(end);
  expect((await sample(view()))?.ended).toBeNull();
  await sample({...view(),message:null});
  expect((await sample(terminal))?.ended).toBeNull();
  await sample(view());
  Object.assign(terminal.message!.snapshot,{epoch:2});
  expect((await sample(terminal))?.ended).toBeNull();
});
it('keeps job status encodable across malformed titles and out-of-range coordinates',async()=>{
  const read=reportSource(lockFor);
  for(const title of ['\u0085bad','\ufeffMill','A\ud800B','\udfff','Å'.repeat(26)]){
    const sample=view();
    Object.assign(sample.message!.dro.marker!,{x:-100000.001});
    const r=(await read(sample,title,lockFor('one'),100))!;
    expect(r.status).toMatchObject({valid:136,x:0,y:0,z:0,posAge:0,progress:2500});
    expect(r.info.name).not.toMatch(/[\p{Cc}\p{Cs}\ufeff]/u);
    expect(encode('pc',r.info,r.info.axes)).not.toBeNull();
    expect(encode('pc',r.status,r.info.axes)).not.toBeNull();
  }
  const atLimit=view();
  Object.assign(atLimit.message!.dro.marker!,{x:100000});
  expect((await read(atLimit,null,lockFor('one'),100))?.status.x).toBe(100000000);
});

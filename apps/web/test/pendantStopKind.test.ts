import {it,expect} from 'vitest';
import {jobHarness,runUntil,start} from '../../../packages/machine/test/jobHarness.ts';
import {reportSource} from '../src/pendant/report.ts';
import {droView} from '../../../packages/machine/src/dro.ts';
import type {LiveView} from '../src/workspace/model.ts';

it.each([['T12 M6','toolChange',2,12,4],['M0','programStop',1,0,4],
  ['T12 M6','toolChange',2,12,2],['T0 M6','toolChange',2,0,2],['M6','toolChange',2,0,2]] as const)(
  'reports only a confirmed %s (%s, kind %i, T%i, state %i)',async(...args)=>{
    const [line,phase,kind,tool,state]=args;
    const h=await jobHarness({rxm:1});
    await start(h,['G21 G90','M3 S1000',...(state===4?['G1 X2 F600']:[]),line,'G1 X0 F600','M5','M30'].join('\n'));
    expect(await runUntil(h,()=>h.session.snapshot.job?.phase===phase,15000)).toBe(true);
    const read=reportSource(()=> 'fixture');
    const s=h.session.snapshot;
    const view={readout:{settings:{xam:1,yam:1,zam:1},phase:{kind:'match'}},staleSince:null,receivedAt:0,now:0,
      message:{observer:false,revision:1,jobRun:1,lag:{amberMs:2400,redMs:3000},dro:droView(s,h.clock.now()),snapshot:s}};
    async function sample(job:unknown,staleSince:number|null=null,base=s.base){
      const message={...view.message,snapshot:{...s,job,base}};
      return read({...view,message,staleSince} as unknown as LiveView,'TinyG','fixture',0);
    }
    expect(await sample(s.job)).toMatchObject({status:{state,...(state===2?{jobRun:0}:{})},stopKind:{kind,tool}});
    expect((await sample(s.job,0))?.stopKind).toBeUndefined();
    for(const other of ['paused','breakpoint','outputsOff','resuming']){
      expect((await sample({...s.job,phase:other}))?.stopKind).toBeUndefined();
    }
    if(kind===2 && state===4){
      expect((await sample(s.job,null,'HELD'))?.stopKind).toBeUndefined();
      expect((await sample(s.job,null,'STOPPING_JOB'))?.stopKind).toBeUndefined();
    }
    if(kind===2) expect((await sample({...s.job,toolChange:null}))?.stopKind).toBeUndefined();
  });

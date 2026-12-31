import {it,expect} from 'vitest';
import {jobHarness,runUntil,start} from '../../../packages/machine/test/jobHarness.ts';
import {reportSource} from '../src/pendant/report.ts';
import {droView} from '../../../packages/machine/src/dro.ts';
import type {LiveView} from '../src/workspace/model.ts';

it.each([['T12 M6','toolChange',2,12],['M0','programStop',1,0]] as const)(
  'reports only a confirmed %s on an active paused job',async(line,phase,kind,tool)=>{
    const h=await jobHarness({rxm:1});
    await start(h,['G21 G90','M3 S1000','G1 X2 F600',line,'G1 X0','M5','M30'].join('\n'));
    expect(await runUntil(h,()=>h.session.snapshot.job?.phase===phase,15000)).toBe(true);
    const read=reportSource(()=> 'fixture');
    const s=h.session.snapshot;
    const view={readout:{settings:{xam:1,yam:1,zam:1},phase:{kind:'match'}},staleSince:null,receivedAt:0,now:0,
      message:{observer:false,revision:1,jobRun:1,lag:{amberMs:2400,redMs:3000},dro:droView(s,h.clock.now()),snapshot:s}};
    async function sample(job:unknown,staleSince:number|null=null){
      const message={...view.message,snapshot:{...s,job}};
      return read({...view,message,staleSince} as unknown as LiveView,'TinyG','fixture',0);
    }
    expect(await sample(s.job)).toMatchObject({status:{state:4},stopKind:{kind,tool}});
    expect((await sample(s.job,0))?.stopKind).toBeUndefined();
    for(const other of ['paused','breakpoint','outputsOff','resuming']){
      expect((await sample({...s.job,phase:other}))?.stopKind).toBeUndefined();
    }
    if(kind===2) expect((await sample({...s.job,toolChange:null}))?.stopKind).toBeUndefined();
  });

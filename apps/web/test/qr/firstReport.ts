import { PHASE_2_RELEASE,withJobs } from '@synthetos/safety';
import { harness } from '../../../../packages/machine/test/sessionHarness.ts';
import { PORT } from '../../../../packages/machine/test/simTransport.ts';
import { jobProgress } from '../../src/workspace/views/jobStatusProgress.ts';
import { readings } from '../loopback/readings.ts';
import { sessionSettings } from '../../../../packages/machine/src/session/settingWrite.ts';
import { pendantAxes, pendantPosition } from '../../src/pendant/axes.ts';

// No ports or live machine. The fixture source always creates a SimTransport.
export async function runningBoard() {
  const build={fb:450.08,fv:0.97,hv:8,layout:10003};
  const h=harness('en',{device:{build},session:{
    manifest:{environment:'staging',builds:[{channel:'bench',dialect:'tinyg-en',fb:build.fb,
      fbs:null,commit:'e'.repeat(40),note:'test'}]},
    release:{...withJobs(PHASE_2_RELEASE,'staging'),feedAccounting:true},
  }});
  void h.session.connect(PORT);
  await h.run(3000);
  const moves=Array.from({length:60},(_,i)=>'G1 X'+(i%2?0:10)+' Y'+(i*0.5)+' F3000');
  const text=['G21 G90','G0 X0 Y0',...moves,'M30'].join('\n');
  if(!h.session.loadJob({name:'part.nc',text}).allowed) throw new Error('Load');
  await h.run(500);
  const travel=h.session.snapshot.job?.report?.travel?.confirm?.text??null;
  if(!h.session.startJob([],{unhomed:true,workZero:true,spindle:true,travel}).allowed) throw new Error('Start');
  return h;
}
export async function firstReport(probe:number,board?:Awaited<ReturnType<typeof runningBoard>>) {
  const h=board??await runningBoard();
  const dialect=h.session.snapshot.classification?.dialectId;
  if(!dialect) throw new Error('Missing board classification');
  const settings=sessionSettings(dialect,h.session.state.values);
  const axes=pendantAxes({settings,reading:false});
  const info={id:71,seq:1,machine:7,axes,units:1,lagMs:2400,staleMs:3000,
    limitsKnown:0,minX:0,minY:0,minZ:0,maxX:0,maxY:0,maxZ:0,spindle:0,spindleControl:0,
    coolant:128,name:'TinyG',length:5};
  for(let i=0;i<100;i++){
    await h.run(50);
    const job=h.session.snapshot.job;
    const sample=readings(h);
    if(job?.phase!=='running'||!sample.feed) continue;
    const pct=jobProgress(job).pct;
    if(!pct) continue;
    const status={id:65,seq:1,machine:7,revision:0,state:3,probe,links:2,gate:0,...sample,
      ...pendantPosition(axes,sample),valid:sample.valid|8,override:0,progress:pct*100,
      jobRun:1,gesture:0,outputs:0,homed:0};
    return {info,status,ended:null,jobName:'private/'+job.name};
  }
  throw new Error('No running report');
}

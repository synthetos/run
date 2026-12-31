import {PHASE_2_RELEASE,withJobs} from '@synthetos/safety';
import {droView,lagThresholds} from '@synthetos/machine';
import {harness} from '../../../../packages/machine/test/sessionHarness.ts';
import {PORT} from '../../../../packages/machine/test/simTransport.ts';
import {sessionSettings} from '../../../../packages/machine/src/session/settingWrite.ts';
import type {LiveView} from '../../src/workspace/model.ts';
import {reportSource} from '../../src/pendant/report.ts';

async function board(){
  const build={fb:450.08,fv:0.97,hv:8,layout:10003};
  const h=harness('en',{device:{build},session:{
    manifest:{environment:'staging',builds:[{channel:'bench',dialect:'tinyg-en',fb:build.fb,
      fbs:null,commit:'e'.repeat(40),note:'test'}]},
    release:{...withJobs(PHASE_2_RELEASE,'staging'),feedAccounting:true},
  }});
  void h.session.connect(PORT);
  await h.run(3000);
  if(!h.session.read(['x','y','z','a']).allowed) throw new Error('Axis read refused');
  await h.run(500);
  const snapshot=h.session.snapshot;
  const dialect=snapshot.classification?.dialectId;
  if(!dialect || !snapshot.identity?.id) throw new Error('Missing board identity');
  const settings=sessionSettings(dialect,h.session.state.values);
  return {h,snapshot,settings};
}

export async function idleReport(){
  const {h,snapshot,settings}=await board();
  const now=h.clock.now();
  const lag=lagThresholds(snapshot);
  const view={
    message:{snapshot,observer:false,lag,dro:droView(snapshot,now)},
    readout:{settings,phase:{kind:'match'}},now,receivedAt:now,staleSince:null,
  } as unknown as LiveView;
  const sample=await reportSource(id=>id)(view,'TinyG',snapshot.identity!.id!,now);
  let oldest=0;
  for(let i=0;i<120;i++){
    await h.run(100);
    const marker=droView(h.session.snapshot,h.clock.now()).marker;
    if(!marker) throw new Error('Missing idle marker');
    oldest=Math.max(oldest,marker.ageMs);
  }
  return {sample,lag,silence:snapshot.link.silenceMs,oldest};
}
export async function heldReports(){
  const {h,settings}=await board();
  const text=['G21 G90','G0 X0 Y0','G1 X60 F60','G1 X0','M30'].join('\n');
  if(!h.session.loadJob({name:'part.nc',text}).allowed) throw new Error('Load');
  await h.run(500);
  const travel=h.session.snapshot.job?.report?.travel?.confirm?.text??null;
  if(!h.session.startJob([],{unhomed:true,workZero:true,spindle:true,travel}).allowed) throw new Error('Start');
  await h.run(1200);
  if(!h.session.feedhold().allowed) throw new Error('Pause');
  await h.run(500);
  const read=reportSource(id=>id),reports=[];
  for(let i=0;i<80;i++){
    await h.run(100);
    const snapshot=h.session.snapshot,now=h.clock.now();
    const view={
      message:{snapshot,observer:false,lag:lagThresholds(snapshot),dro:droView(snapshot,now)},
      readout:{settings,phase:{kind:'match'}},now,receivedAt:now,staleSince:null,
    } as unknown as LiveView;
    reports.push(await read(view,'Mill',snapshot.identity!.id!,now));
  }
  return reports;
}

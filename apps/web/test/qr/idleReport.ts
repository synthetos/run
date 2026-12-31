import {PHASE_2_RELEASE,withJobs} from '@synthetos/safety';
import {droView,lagThresholds} from '@synthetos/machine';
import {harness} from '../../../../packages/machine/test/sessionHarness.ts';
import {PORT} from '../../../../packages/machine/test/simTransport.ts';
import {sessionSettings} from '../../../../packages/machine/src/session/settingWrite.ts';
import type {LiveView} from '../../src/workspace/model.ts';
import {reportSource} from '../../src/pendant/report.ts';

export async function idleReport(){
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
  const now=h.clock.now();
  const lag=lagThresholds(snapshot);
  const view={
    message:{snapshot,observer:false,lag,dro:droView(snapshot,now)},
    readout:{settings,phase:{kind:'match'}},now,receivedAt:now,staleSince:null,
  } as unknown as LiveView;
  const sample=await reportSource(id=>id)(view,'TinyG',snapshot.identity.id,now);
  let oldest=0;
  for(let i=0;i<120;i++){
    await h.run(100);
    const marker=droView(h.session.snapshot,h.clock.now()).marker;
    if(!marker) throw new Error('Missing idle marker');
    oldest=Math.max(oldest,marker.ageMs);
  }
  return {sample,lag,silence:snapshot.link.silenceMs,oldest};
}

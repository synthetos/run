import {watchMachine} from '../../../apps/web/src/machine-worker/pendant/watchPublisher.ts';
import {statusHub} from '../../../apps/web/src/cloud/pendantV2/statusRate.ts';
import { MachineSession } from '@synthetos/machine';
import { FAKE_GRANTED_PORT, FAKE_SERIAL_GLOBAL, createTransportSource, realTimeClock, type FakeSerialRegistry } from '../fake-serial/transport.ts';
import { CONFIRM, EN_APPROVED, JOBS_RELEASE_NO_FI, zigzag } from '../../../packages/machine/test/jobHarness.ts';
import { readings } from '../../../apps/web/test/loopback/readings.ts';
import { jobProgress } from '../../../apps/web/src/workspace/views/jobStatusProgress.ts';

export async function waitUntil(ready:()=>boolean,ms=8000) {
  const deadline=performance.now()+ms;
  while(!ready()){
    if(performance.now()>deadline) throw new Error('Timed out: '+ready.toString());
    await new Promise(resolve=>setTimeout(resolve,10));
  }
}

function projection(session:MachineSession,clock:ReturnType<typeof realTimeClock>,run:number) {
  const job=session.snapshot.job;
  const phase=job?.phase;
  const active=phase==='running'||phase==='paused';
  const stopping=active && session.state.job?.stopping;
  const state=stopping?8:phase==='running'?3:phase==='paused'?4:
    session.snapshot.base==='IDLE_UNHOMED'?2:11;
  const data=readings({session,clock});
  const progress=job && active?jobProgress(job).pct:null;
  return {...data,state,probe:0,valid:(data.valid&~256)|(progress===null?0:8),
    jobRun:progress===null?0:run,progress:(progress??0)*100};
}

function publication(session:MachineSession,project:()=>ReturnType<typeof projection>){
  let mark=0;
  const hub=statusHub<ReturnType<typeof projection>>(n=>{mark=n;});
  const failures=new Set<(e:unknown)=>void>();
  let source:ReturnType<typeof watchMachine>|undefined;
  function close(){
    source?.close();
    source=undefined;
    failures.clear();
    hub.close();
  }
  function watch(send:Parameters<typeof hub.open>[0],fail:(e:unknown)=>void){
    const notify=(e:unknown)=>fail(e);
    failures.add(notify);
    source??=watchMachine(session,project,s=>hub.publish(s,mark),error=>{
      for(const f of failures) f(error);
      close();
    });
    const lane=hub.open(send,notify);
    return {
      probe(value:number){lane.probe(value);hub.mark();},
      stopPending:lane.stopPending,
      changed(){source?.changed();},
      close(){
        lane.close();
        failures.delete(notify);
        if(!failures.size) close();
      },
    };
  }
  return {watch,close};
}

// Only the fake-serial build's port. Its model and the session both use host timers.
export async function openBoard(){
  const clock=realTimeClock();
  const source=createTransportSource();
  const build={fb:450.07,fv:0.97,hv:8,layout:10003};
  const manifest={...EN_APPROVED,builds:EN_APPROVED.builds.map(b=>({...b,fb:build.fb}))};
  const session=new MachineSession({source,clock,manifest,release:JOBS_RELEASE_NO_FI});
  const globals=globalThis as unknown as Record<string,FakeSerialRegistry>;
  if(globals[FAKE_SERIAL_GLOBAL]) throw new Error('Fake serial registry busy');
  globals[FAKE_SERIAL_GLOBAL]={ports:[],next:{build}};
  let run=0;
  const stream=publication(session,()=>projection(session,clock,run));
  const close=async()=>{
    stream.close();
    await session.disconnect();
    delete globals[FAKE_SERIAL_GLOBAL];
  };
  try {
    if(!(await session.connect(FAKE_GRANTED_PORT)).ok) throw new Error('Fake serial connection failed');
    await waitUntil(()=>session.snapshot.base==='IDLE_UNHOMED');
    const endpoint=globals[FAKE_SERIAL_GLOBAL]?.ports.at(-1)?.endpoint;
    if(!endpoint) throw new Error('No fake endpoint');
    const writes=()=>new TextDecoder().decode(endpoint.transcript.bytesOf('host-write'));
    async function start(long=false,name='part.nc'){
      const text=long ? zigzag(100,Array<string>(6).fill(zigzag(100).split('M30')[0]!)) : zigzag(100);
      const load=session.loadJob({name,text});
      if(!load.allowed) throw new Error(load.reason);
      await waitUntil(()=>{
        const s=session.state;
        return s.job?.phase==='ready' && !s.motion && !s.rxm.step && !s.queue.length &&
          !s.expected.some(e=>!e.late) && !s.writing;
      });
      const travel=session.snapshot.job?.report?.travel?.confirm?.text??null;
      const result=session.startJob([],{...CONFIRM,travel});
      if(!result.allowed) throw new Error(result.reason);
      do {run=crypto.getRandomValues(new Uint32Array(1))[0]!;} while(!run);
    }
    async function write(end:boolean){
      const before=writes().length;
      const result=await session.stopWritten(end?'stopJob':'feedhold');
      if(result===true && !writes().slice(before).includes('!')) throw new Error('Missing stop byte');
      return result;
    }
    const ended=()=>session.snapshot.job?.phase==='stopped';
    const held=()=>session.snapshot.base==='HELD' && session.snapshot.job?.phase==='paused';
    function resume(){
      const result=session.request({intent:'resume'});
      if(!result.allowed) throw new Error(result.reason);
    }
    return {start,writes,write,ended,held,close,resume,firmware:session.snapshot.identity?.fb,
      watch:stream.watch,
      file:()=>session.snapshot.job?.name??'',
      executing:()=>session.snapshot.job?.executing?.n??0,
      velocity:()=>session.snapshot.live.vel,
      snapshot:()=>projection(session,clock,run)};
  }catch(error){
    await close();
    throw error;
  }
}

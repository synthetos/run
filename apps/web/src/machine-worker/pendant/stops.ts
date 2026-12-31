import {finishedCycle} from '../../pendant/finishedCycle.ts';
import {controlClients} from './controlClients.ts';
import {phoneMotionBuild,type MachineSession} from '@synthetos/machine';
import {controlBoard,type ControlOptions} from './controlBoard.ts';
import {tickPort} from './tickPort.ts';
import type {PhoneWrites} from './phoneWrites.ts';
import {pack} from '../../../../../packages/pendant-wire/src/packing.ts';
import {PendantStops} from '../pendantStops.ts';
import type {StopSession} from '../stopService.ts';
import type {StopHistory} from '../stopHistory.ts';
import {workerJobRun} from './jobRun.ts';
import {bindControlPort,type Input} from './port.ts';

export type Install={device:MachineSession;options:Omit<ControlOptions,'machine'>};
type Board={session:StopSession;lock:()=>string|null;history:StopHistory;writes:PhoneWrites};
type Reply=ReturnType<typeof bindControlPort>['post'];
type Request=Parameters<PendantStops['stop']>[0];
type Receipt=Parameters<Parameters<PendantStops['stop']>[1]>[0];
const ctx={channel:'relay',from:'pc',features:0,axes:7} as const;

type Snapshot=StopSession['snapshot'];
type Pending={pause:boolean;epoch:number;start:number|null;scoped:boolean;local?:{before:Snapshot['notices']['motion']}};

function awaitingEnd({job,live,motion}:Snapshot,entry:Pending){
  if(entry.scoped) return !!motion;
  if(entry.pause) return job?.phase!=='paused' && !live.hold;
  return !job || job.startedAt!==entry.start || !['done','stopped','failed'].includes(job.phase);
}

function stopped(s:Snapshot,local:NonNullable<Pending['local']>){
  // complete() in motion/endings.ts creates this notice after the stop polls
  // and all closing answers. Neither an old notice nor idle alone proves it.
  const notice=s.notices.motion;
  const {machineClass,vel,hold}=s.live;
  return notice!==local.before && notice?.kind==='stopped' && !s.motion &&
    !s.overlays.includes('FAULT') && !s.overlays.includes('STALE') &&
    vel===0 && hold===0 && (machineClass==='idle' || machineClass==='end' || finishedCycle(s));
}

function phone(board:Board,session:string,machine:()=>number,{post,clients}:{post:Reply;clients:ReturnType<typeof controlClients>|undefined}){
  const {session:device}=board;
  const pending=new Map<number,Pending>();
  const gate=new PendantStops(board.history,{
    nonce:session.slice(0,16),
    get machine(){return machine();},
    get lockName(){return board.lock()??'';},
    jobRun:()=>workerJobRun(device),
    write:intent=>board.writes.write(session.slice(0,16),intent),
    release:target=>clients?.release(session,target),
    close:()=>post({kind:'close',session,reason:1}),
  });
  function check(){
    const snapshot=device.snapshot;
    const {epoch,overlays}=snapshot;
    for(const [id,entry] of pending){
      if(entry.epoch!==epoch || overlays.includes('LOST')){pending.delete(id);continue;}
      if(entry.local){
        if(snapshot.motion?.stopping && snapshot.base==='STOPPING_JOB') continue;
        // Only the end of the stop observed at Written can confirm this ID.
        if(!stopped(snapshot,entry.local)){pending.delete(id);continue;}
      }else if(awaitingEnd(snapshot,entry)) continue;
      pending.delete(id);
      void gate.done(id,send);
    }
  }
  async function send(row:Receipt){
    const bytes=pack(ctx,[row]);
    if(bytes) post({kind:'send',session,class:'stop',channel:'relay',bytes});
  }
  function request(row:Request){
    const {epoch,job}=device.snapshot;
    let received=false;
    void gate.stop(row,async receipt=>{
      if(receipt.phase===1) received=true;
      await send(receipt);
      if(receipt.phase!==2) return;
      if(pending.size>=1024) pending.delete(pending.keys().next().value!);
      const pause=row.action===1 || receipt.applied===2;
      const entry:Pending={epoch,scoped:row.action===2 || row.action===3,start:job?.startedAt??null,pause};
      if(row.action===4 && row.target===0 && !pause){
        // A replay of Written has no preceding Received on this callback.
        // It must never adopt a later stop, even one on the same machine.
        if(!received) return;
        const s=device.snapshot;
        if(s.base!=='STOPPING_JOB' || !s.motion?.stopping) return;
        entry.local={before:s.notices.motion};
      }
      pending.set(receipt.opId,entry);
      check();
    });
  }
  return {request,check};
}

export function stopPort(port:MessagePort,board:Board,install?:Install){
  let lock:string|null=null,machine=-1;
  const sessions=new Map<string,ReturnType<typeof phone>>();
  let control:ReturnType<typeof controlBoard>|undefined;
  let clients:ReturnType<typeof controlClients>|undefined;
  let ticks:ReturnType<typeof tickPort>|undefined;
  function dispatch(m:Input){
    if(m.kind==='open'){
      sessions.set(m.session,phone(board,m.session,()=>machine,{post:endpoint.post,clients}));
    }else if(m.kind==='close') sessions.delete(m.session);
    else if(m.kind==='records' && m.channel==='relay'){
      const row=m.records[0];
      if(row?.id===4 && (clients?[1,2,3,4]:[1,4]).includes(Number(row['action']))) sessions.get(m.session)?.request(row);
    }
  }
  const endpoint=bindControlPort(port,m=>{
    dispatch(m);
    // Clock bookkeeping must never prevent a stop from reaching the session.
    if(m.kind==='page') control?.lapse(m.event);
    ticks?.receive(m,endpoint.post,(book,valid)=>clients?.receive(m,book,valid));
    if(m.kind==='records' && m.channel==='cmd') control?.sync();
  });
  // The stop endpoint must already be listening if optional control fails.
  try{
    ticks=tickPort(board.session,due=>control?.sync(due),()=>control?.lapse('pageMotion'));
    if(install){
      const peers=controlClients(endpoint.post,()=>control?.host);
      control=controlBoard(install.device,{...install.options,machine:()=>machine,
        indicator(session){endpoint.post({kind:'owner',session});install.options.indicator(session);},
        result(session,row){peers.result(session,row);install.options.result(session,row);},
      });
      clients=peers;
    }
  }catch{
    // No control clients or motion grants. Keep Pause and Stop job available.
  }
  let needsFirmware=false;
  function sync(){
    if(control && install){
      const s=install.device.state;
      const older=!!s.port && typeof s.identity?.fb==='number' && !phoneMotionBuild(s);
      if(older!==needsFirmware){
        needsFirmware=older;
        endpoint.post({kind:'firmware',needsFirmware});
      }
    }
    ticks?.check();
    clients?.sync();
    const name=board.lock();
    if(lock!==name){
      lock=name;
      machine=-1;
      control?.sync();
      if(name) return crypto.subtle.digest('SHA-256',new TextEncoder().encode(name)).then(hash=>{
        if(lock===name){machine=new DataView(hash).getUint32(0,true)||1;control?.sync();}
      });
    }
    for(const entry of sessions.values()) entry.check();
    return undefined;
  }
  return {sync,control,raise:()=>ticks?.raise(),dispose(){control?.dispose();ticks?.dispose();sessions.clear();endpoint.dispose();}};
}

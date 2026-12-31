import {finishedCycle} from '../../pendant/finishedCycle.ts';
import {tickPort} from './tickPort.ts';
import type {PhoneWrites} from './phoneWrites.ts';
import {pack} from '../../../../../packages/pendant-wire/src/packing.ts';
import {PendantStops} from '../pendantStops.ts';
import type {StopSession} from '../stopService.ts';
import type {StopHistory} from '../stopHistory.ts';
import {workerJobRun} from './jobRun.ts';
import {bindControlPort} from './port.ts';

type Board={session:StopSession;lock:()=>string|null;history:StopHistory;writes:PhoneWrites};
type Reply=ReturnType<typeof bindControlPort>['post'];
type Request=Parameters<PendantStops['stop']>[0];
type Receipt=Parameters<Parameters<PendantStops['stop']>[1]>[0];
const ctx={channel:'relay',from:'pc',features:0,axes:7} as const;

type Snapshot=StopSession['snapshot'];
type Pending={pause:boolean;epoch:number;start:number|null;local?:{before:Snapshot['notices']['motion']}};

function stopped(s:Snapshot,local:NonNullable<Pending['local']>){
  // complete() in motion/endings.ts creates this notice after the stop polls
  // and all closing answers. Neither an old notice nor idle alone proves it.
  const notice=s.notices.motion;
  const {machineClass,vel,hold}=s.live;
  return notice!==local.before && notice?.kind==='stopped' && !s.motion &&
    !s.overlays.includes('FAULT') && !s.overlays.includes('STALE') &&
    vel===0 && hold===0 && (machineClass==='idle' || machineClass==='end' || finishedCycle(s));
}

function phone(board:Board,session:string,machine:()=>number,post:Reply){
  const {session:device}=board;
  const pending=new Map<number,Pending>();
  const gate=new PendantStops(board.history,{
    nonce:session.slice(0,16),
    get machine(){return machine();},
    get lockName(){return board.lock()??'';},
    jobRun:()=>workerJobRun(device),
    write:intent=>board.writes.write(session.slice(0,16),intent),
    close:()=>post({kind:'close',session,reason:1}),
  });
  function check(){
    const snapshot=device.snapshot;
    const {epoch,job,live,overlays}=snapshot;
    for(const [id,entry] of pending){
      if(entry.epoch!==epoch || overlays.includes('LOST')){pending.delete(id);continue;}
      if(entry.local){
        if(snapshot.motion?.stopping && snapshot.base==='STOPPING_JOB') continue;
        // Only the end of the stop observed at Written can confirm this ID.
        if(!stopped(snapshot,entry.local)){pending.delete(id);continue;}
      }else if(entry.pause ? job?.phase!=='paused' && !live.hold :
        !job || job.startedAt!==entry.start || !['done','stopped','failed'].includes(job.phase)) continue;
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
      const entry:Pending={epoch,start:job?.startedAt??null,pause};
      if(row.target===0 && !pause){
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

export function stopPort(port:MessagePort,board:Board){
  let lock:string|null=null,machine=-1;
  const sessions=new Map<string,ReturnType<typeof phone>>();
  const ticks=tickPort(board.session);
  const endpoint=bindControlPort(port,m=>{
    if(m.kind==='open'){
      sessions.set(m.session,phone(board,m.session,()=>machine,endpoint.post));
    }else if(m.kind==='close') sessions.delete(m.session);
    else if(m.kind==='records' && m.channel==='relay'){
      const row=m.records[0];
      if(row?.id===4 && (row['action']===1 || row['action']===4)) sessions.get(m.session)?.request(row);
    }
    // Clock bookkeeping must never prevent a stop from reaching the session.
    ticks.receive(m,endpoint.post);
  });
  function sync(){
    ticks.check();
    const name=board.lock();
    if(lock!==name){
      lock=name;
      machine=-1;
      if(name) return crypto.subtle.digest('SHA-256',new TextEncoder().encode(name)).then(hash=>{
        if(lock===name) machine=new DataView(hash).getUint32(0,true)||1;
      });
    }
    for(const entry of sessions.values()) entry.check();
    return undefined;
  }
  return {sync,raise:ticks.raise,dispose(){ticks.dispose();sessions.clear();endpoint.dispose();}};
}

import {settingWriteActive,sessionSettings,type MachineSession} from '@synthetos/machine';
import type {LockState} from '../machineLock.ts';
import {machineLockName,type LockManagerLike} from '../stopChannel.ts';
import {holdHost} from './holdHost.ts';

type State=MachineSession['state'];
type Board=Parameters<typeof holdHost>[1];
export type ControlOptions=Pick<Board,'now'|'wall'|'indicator'|'result'> & {
  reads?:Parameters<typeof holdHost>[2];
  locks:LockManagerLike|null;lock():LockState;machine():number;
};

function safeMachine(s:State){
  // A page lift or tool-change return can have more lines to come.
  if(settingWriteActive(s)) return false;
  if(s.job?.phase==='resuming' || s.job?.resumeSteps.length) return false;
  if(s.motion && s.motion.op!=='stop' && typeof s.motion.jogOwner!=='object') return false;
  return ['idle','running','jogging','held','end','programStop'].includes(s.live.machineClass??'') &&
    !['ALARM','SHUTDOWN','PANIC','INTERLOCK','HOMING'].includes(s.base);
}

export function phoneBoardState(s:State){
  if(s.classification?.dialectId!=='tinyg-en') return {axes:0,safe:false};
  const settings=sessionSettings('tinyg-en',s.values);
  const axes=(settings['xam']===1?1:0)|(settings['yam']===1?2:0)|(settings['zam']===1?4:0);
  const known=(['x','y','z'] as const).every((k,i)=>!(axes&(1<<i)) || Number.isFinite(s.live.pos[k]));
  const safe=!!axes && known && s.overlays.length===0 && !s.fault && !s.notices.positionCheckRequired &&
    !s.live.interruptedHome && !s.live.interruptedJob && safeMachine(s);
  return {axes,safe};
}

type Host=ReturnType<typeof holdHost>;
type Lease={epoch:number;machine:number;name:string;abort:AbortController;release?:()=>void};
const exclusive='synthetos-phone-control';

function eligible(device:MachineSession,o:ControlOptions){
  const s=device.state,lock=o.lock(),id=s.identity?.id,machine=o.machine();
  if(lock.kind!=='held' || !id || lock.name!==machineLockName(id,'') || !s.port || !(machine>0) ||
      s.overlays.includes('LOST') || s.classification?.mode!=='full' || s.classification.dialectId!=='tinyg-en') return;
  return {epoch:s.epoch,machine,name:lock.name};
}

// Only this origin's first eligible worker hosts control. The machine lock
// alone cannot arbitrate two tabs holding different boards.
export function controlBoard(device:MachineSession,o:ControlOptions){
  let lease:Lease|undefined,host:Host|undefined;
  let closed=false;
  let observe:(due?:number)=>void=()=>{};
  let proof:ReturnType<typeof restProof>|undefined;
  function retire(){
    const previous=lease,old=host;
    lease=undefined;
    host=undefined;
    proof=undefined;
    previous?.abort.abort();
    old?.lapse('lost');
    old?.dispose();
    previous?.release?.();
  }
  function current(l:Lease){
    const wanted=eligible(device,o);
    return !closed && l===lease && wanted?.epoch===l.epoch && wanted.name===l.name && wanted.machine===l.machine;
  }
  async function grant(l:Lease){
    if(!current(l)) return;
    const held=new Promise<void>(resolve=>{l.release=resolve;});
    let report=0;
    let last:State|undefined,sample:ReturnType<typeof phoneBoardState>;
    function read(){
      if(last!==device.state){
        sample=phoneBoardState(device.state);
        last=device.state;
      }
      return {...sample,machine:l.machine,staging:true,locked:current(l),report};
    }
    host=holdHost(device,{
      now:o.now,wall:o.wall,result:o.result,indicator:o.indicator,
      observe(fn){observe=fn;return ()=>{observe=()=>{};};},
      read,
    },o.reads);
    proof=restProof(device,host,()=>current(l),()=>++report);
    return held;
  }
  function sync(due?:number){
    if(closed || !o.locks) return;
    if(lease && !current(lease)) retire();
    const target=eligible(device,o);
    if(!lease && target){
      const l={...target,abort:new AbortController()};
      lease=l;
      void o.locks.request(exclusive,{ifAvailable:false,signal:l.abort.signal},
        lock=>lock?grant(l):Promise.resolve()).catch(()=>{if(l===lease) retire();});
    }
    observe(due);
    proof?.();
  }
  const unsubscribe=device.subscribe(()=>sync());
  try{sync();}catch(error){closed=true;unsubscribe();retire();throw error;}
  return {get host(){return host;},sync,
    lapse(reason:Parameters<Host['lapse']>[0]){host?.lapse(reason);},
    dispose(){closed=true;unsubscribe();retire();}};
}

function blocked(s:State){
  return s.motion || s.writing || s.queue.length || s.expected.length;
}

function freshRest(s:State,before:State['values']){
  const vel=s.values['vel'],qr=s.values['qr'];
  if(vel===before['vel'] || qr===before['qr'] || vel?.status!==0 || qr?.status!==0) return;
  if(typeof vel.value==='number' && typeof qr.value==='number') return {vel:vel.value,qr:qr.value};
  return undefined;
}

// A pushed status can omit qr. Never combine it with a cached queue count.
// Ask only after motion has ended and only judge the new pair of answers.
function restProof(device:MachineSession,host:Host,current:()=>boolean,next:()=>number){
  let before:State['values']|undefined,scheduled=false;
  return ()=>{
    if(!host.needsRest || device.state.motion){before=undefined;return;}
    const s=device.state;
    if(blocked(s) || scheduled) return;
    if(before){
      const row=freshRest(s,before);
      before=undefined;
      if(row) host.report({seq:next(),...row});
      return;
    }
    scheduled=true;
    queueMicrotask(()=>{
      scheduled=false;
      const state=device.state;
      if(!current() || !host.needsRest || blocked(state) || !phoneBoardState(state).safe) return;
      before=state.values;
      if(!device.read(['vel','qr']).allowed) before=undefined;
    });
  };
}

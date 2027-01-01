import type { StopHistory } from './stopHistory.ts';
import type { StopAck } from './stopChannel.ts';

type Request={id:number;machine?:unknown;action?:unknown;target?:unknown;opId?:unknown};
type Receipt={id:66;opId:number;phase:number;applied:number};
type Send=(row:Receipt)=>Promise<void>;
type Gate={
  nonce:string; machine:number; lockName:string; jobRun:()=>number;
  write:(intent:'feedhold'|'stopJob')=>Promise<StopAck['accepted']>;
  release?:(target:number)=>Promise<StopAck['accepted']>|undefined;
  close:()=>void;
};
type Entry={row:Request;ack:Receipt;asPause:boolean};

function operation(row:Request,scoped:boolean){
  const {action,opId}=row;
  if(row.id!==4 || (action!==1 && action!==4 && !scoped) || typeof opId!=='number' ||
    !Number.isInteger(opId) || opId<1 || opId>0xffffffff) throw new Error('Invalid stop');
  return opId;
}
function changedEntry(entry:Entry|undefined,row:Request){
  if(!entry) return false;
  const prior=entry.row;
  return prior.machine!==row.machine || prior.action!==row.action || prior.target!==row.target;
}

// A watch session accepts Pause and targeted StopJob only. The machine
// worker supplies its existing physical receipt history to every session.
export class PendantStops {
  readonly #history:StopHistory;
  readonly #gate:Gate;
  readonly #seen=new Map<number,Entry>();
  #highest=0;

  constructor(history:StopHistory,gate:Gate){
    if(!/^[0-9a-f]{16}$/.test(gate.nonce)) throw new RangeError();
    this.#history=history;
    this.#gate=gate;
  }

  async done(opId:number,send:Send){
    const entry=this.#seen.get(opId);
    if(entry?.ack.phase===2) await this.#publish(entry,3,send);
  }

  #publish(entry:Entry,phase:number,send:Send){
    entry.ack={...entry.ack,phase,applied:phase===1?0:entry.asPause?2:1};
    return send({...entry.ack});
  }

  #remember(opId:number,entry:Entry){
    this.#highest=Math.max(this.#highest,opId);
    for(const id of this.#seen.keys()) if(id<=this.#highest-1024) this.#seen.delete(id);
    this.#seen.set(opId,entry);
  }

  async stop(row:Request,send:Send){
    const {action}=row;
    const scoped=!!this.#gate.release && [2,3].includes(Number(action));
    const opId=operation(row,scoped);
    const prior=this.#seen.get(opId);
    const fault=opId>this.#highest+1024 || changedEntry(prior,row);
    if(prior && !fault) return send({...prior.ack});
    if(opId<=this.#highest-1024 && action!==1) return send({id:66,opId,phase:6,applied:0});
    // With a port but no digest yet, never choose a job. A hold is safe on every open port.
    const {refuse,asPause}=this.#mapping(row,fault);
    const entry:Entry={row:{...row},ack:{id:66,opId,phase:1,applied:0},asPause};
    if(!fault && opId>this.#highest-1024) this.#remember(opId,entry);
    if(refuse) return this.#publish(entry,4,send);
    if(scoped && !fault) return this.#release(entry,send);
    const pending=this.#dispatch(entry,action===4 && !asPause,send);
    if(fault || opId===0xffffffff) this.#gate.close();
    return pending;
  }

  async #release(entry:Entry,send:Send){
    const writing=this.#gate.release?.(Number(entry.row.target));
    if(!writing) return this.#publish(entry,5,send);
    void this.#publish(entry,1,send).catch(()=>{});
    const timer=setTimeout(()=>{void this.#publish(entry,4,send).catch(()=>{});},200);
    const ok=await writing.catch(()=>false);
    clearTimeout(timer);
    return this.#publish(entry,ok==='not-needed'?5:ok?2:4,send);
  }

  #mapping({action,target,machine}:Request,fault:boolean){
    const identifying=this.#gate.machine===-1 && !!this.#gate.lockName;
    return {
      refuse:!fault && !identifying && machine!==this.#gate.machine,
      asPause:fault || (action===4 && (identifying || target!==this.#gate.jobRun())),
    };
  }

  async #dispatch(entry:Entry,end:boolean,send:Send){
    const gate=this.#gate;
    const id='p.'+gate.nonce+'.'+entry.ack.opId;
    let answer!:(result:StopAck['accepted'])=>void;
    const completion=new Promise<StopAck['accepted']>(resolve=>{answer=resolve;});
    let recovered=false;
    const reply=this.#history.begin({v:1,kind:'stop-request',id,action:end?'stopJob':'pause'},
      gate.lockName,ack=>{
        if(ack.accepted===true){
          recovered=true;
          if(entry.ack.phase===4) void this.#publish(entry,2,send).catch(()=>{});
        }
        answer(ack.accepted);
      },'port');
    // Issue the stop before any network send. A lost response cannot delay the write.
    if(reply){
      const written=gate.write(end?'stopJob':'feedhold');
      void written.then(result=>{
        if(entry.ack.phase===4){
          if(result===true) void this.#publish(entry,2,send).catch(()=>{});
        }else reply(result);
      },()=>{if(entry.ack.phase!==4) reply(false);});
    }
    const timer=setTimeout(()=>{
      if(reply) reply(false);
      else answer(false);
    },200);
    void this.#publish(entry,1,send).catch(()=>{});
    const result=await completion;
    clearTimeout(timer);
    await this.#publish(entry,result==='not-needed'?5:result || recovered?2:4,send);
  }
}

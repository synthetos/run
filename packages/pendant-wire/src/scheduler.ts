import { Rotation,type Item } from './rotation.ts';
import { Commands } from './commands.ts';
import type { Sender } from './frames.ts';
import type { Context } from './packing.ts';

type Path='direct'|'relay';
const lane=()=>({
  rotation:new Rotation(), session:[] as Item[], fifo:[] as Item[],
  state:new Map<number,{r:Item;at:number}>(), next:0,
  candidates:new Map<number,number>(),
});
type Lane=ReturnType<typeof lane>;
const isSession=(id:number)=>id>=80||id>=32&&id<64;
function session(l:Lane,r:Item){
  if((r.id===37||r.id===84)&&r.kind===3){
    const n=Number(r.negotiation);
    const count=l.candidates.get(n)??0;
    if(count>=20)return 'ignored';
    l.candidates.set(n,count+1);
  }
  if(r.id!==37&&r.id!==84&&l.session.filter(x=>x.id!==37&&x.id!==84).length>=8)return 'fault';
  l.session.push(r);
  return 'queued';
}

function realtime(l:Lane,now:number,buffer:number){
  for(const [key,{r,at}] of l.state){
    if((r.id<=5||r.id===64)&&now-at>=50)l.state.delete(key);
  }
  if(buffer>4){l.state.clear();return [];}
  if(!l.state.size||now<l.next||l.state.has(5)&&!l.state.has(1))return [];
  const batch=[...l.state.values()].map(x=>x.r);
  l.state.clear();
  l.next=now+50;
  return batch;
}

function clearOldJob(l:Lane,r:Item){
  const obsolete=(j:Item)=>j.id===72 && (r.machine!==j.machine ||
    (r.id===65 && (!(Number(r.valid)&8) || r.jobRun!==j.jobRun)) ||
    (r.id===72 && r.seq!==j.seq));
  const pending=l.state.get(72);
  if(pending && obsolete(pending.r)) l.state.delete(72);
  if(l.fifo.some(obsolete)) l.fifo=l.fifo.filter(item=>!obsolete(item));
}

function usesFifo(id:number,repeat:boolean){
  return [67,70].includes(id) || (!repeat && [68,71,72].includes(id));
}

// Call take immediately before reserving a counter, never pre-fill a send queue.
export class Scheduler {
  readonly #lanes=new Map<Path,Lane>();
  readonly #commands=new Commands();
  readonly #phone:boolean;
  #arm=0;
  constructor(from:'phone'|'pc',paths:Path[]){
    this.#phone=from==='phone';
    for(const path of paths)this.#lanes.set(path,lane());
  }

  terminal(op:number){for(const l of this.#lanes.values())l.rotation.terminal(op);}
  result(cmd:number){this.#commands.result(cmd);}
  confirmDisarm(arm:number){
    if(this.#arm!==arm)return;
    this.#arm=0;
    for(const l of this.#lanes.values())l.rotation.confirm(arm);
  }

  #broadcast(r:Item,now:number){
    if(r.id===17&&Number(r.armId)>this.#arm){
      this.#arm=Number(r.armId);
      this.#commands.clear();
      for(const l of this.#lanes.values()){
        l.session=l.session.filter(x=>x.id===36);
        l.state.clear();
      }
    }
    let outcome='ignored';
    for(const l of this.#lanes.values())outcome=l.rotation.offer(r,now);
    return outcome;
  }

  offer(path:Path,r:Item,now:number,repeat=false):string{
    if(r.id===4||r.id===17)return this.#broadcast(r,now);
    const l=this.#lanes.get(path);
    if(!l||this.#arm&&r.id!==36)return 'ignored';
    if(isSession(r.id))return session(l,r);
    if(!this.#phone && [65,71,72].includes(r.id)) clearOldJob(l,r);
    if(r.id===66)l.rotation.ack(r);
    else if(this.#phone&&r.id>5)return this.#commands.offer(path,r);
    else if(usesFifo(r.id,repeat)) {
      l.state.delete(r.id);
      l.fifo.push(r);
    }
    else l.state.set(r.id<=3?1:r.id,{r,at:now});
    return 'queued';
  }

  take(path:Path,now:number,buffer=0){
    const l=this.#lanes.get(path);
    if(!l)return null;
    const stop=l.rotation.take(now);
    const ordinary=stop??l.session.shift()??l.fifo.shift()??this.#commands.take(path,now);
    const records=ordinary?[ordinary]:realtime(l,now,buffer);
    const channel:Context['channel']=path==='relay'?'relay':stop||!ordinary?'rt':'cmd';
    return records.length?{channel,records}:null;
  }

  sealNext(sender:Sender,path:Path,now:number,ctx:Omit<Context,'channel'>){
    const batch=this.take(path,now);
    return batch?sender.send({...ctx,channel:batch.channel},batch.records):null;
  }
}

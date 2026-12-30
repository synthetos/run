import type {Scheduler} from '../../../../packages/pendant-wire/src/scheduler.ts';
import type {Item} from '../../../../packages/pendant-wire/src/rotation.ts';
import type {ReferenceState} from './referenceState.ts';
import type {ReferenceMotion} from './referenceMotion.ts';

type Mode='idle'|'arming'|'armed'|'disarming'|'closed';
type Pending={sent:number;query?:number};
type Host={
  queue:Scheduler; view:ReferenceState; motion:ReferenceMotion;
  ms:number; send:(r:Item)=>string; control:boolean;
};

export class ReferenceControl{
  readonly #pending=new Map<number,Pending>();
  readonly #host:Host;
  #cmd=0;
  #arm=0;
  #barrier=0;
  mode:Mode='idle';
  outcome:'unknown'|'refused'|'applied'|null=null;

  constructor(host:Host){this.#host=host;}
  status(gate:number){
    if(this.mode==='arming'&&gate>=2&&gate<=4){
      this.mode='armed';
      this.#finish(this.#arm);
    }else if(gate<=1&&(this.mode==='armed'||this.mode==='disarming'&&this.#host.view.seq>this.#barrier)){
      this.#host.queue.confirmDisarm(this.#arm);
      this.mode='idle';
      this.#host.motion.active=null;
    }
  }
  disarm(){
    if(this.mode!=='arming'&&this.mode!=='armed')return;
    this.mode='disarming';
    this.#barrier=this.#host.view.seq;
    this.#host.motion.active=null;
    this.#host.send({id:17,armId:this.#arm,reason:1});
  }
  suspend(){this.#host.view.suspend();this.disarm();}
  close(){
    if(this.mode==='closed')return;
    this.#host.send({id:36,reason:1});
    if(this.#pending.size)this.outcome='unknown';
    this.mode='closed';
    this.#host.motion.active=null;
  }

  command(id:16|18|19|21){
    const h=this.#host;
    if(!h.control||h.view.waiting||this.mode!==(id===16?'idle':'armed'))return;
    const fields:Item=id===16?{id,grantGen:1}:id===18?{id,dir:1,distance:1,feed:1000}
      :id===19?{id,revision:0,axes:1}:{id,jobRun:1};
    if(!h.view.fresh(h.ms,1000))return;
    const cmdId=++this.#cmd;
    if(h.send({...fields,...h.view.echo,machine:h.view.machine,cmdId})!=='queued'){
      this.outcome='refused';
      return;
    }
    this.#pending.set(cmdId,{sent:h.ms});
    if(id===16){this.mode='arming';this.#arm=cmdId;}
  }
  #finish(cmd:number){
    this.#pending.delete(cmd);
    this.#host.queue.result(cmd);
  }
  result(cmd:number,outcome:number){
    if(!this.#pending.has(cmd)||outcome===5||this.mode==='closed')return;
    if(outcome===6){
      this.outcome='unknown';
      if(cmd===this.#arm)this.disarm();
      return;
    }
    this.#finish(cmd);
    this.outcome=outcome===1?'applied':'refused';
    if(cmd===this.#arm&&this.mode==='arming')this.mode=outcome===1?'armed':'idle';
  }
  queries(){
    for(const [cmdId,p] of this.#pending){
      if(p.query!==undefined&&this.#host.ms-p.query>=5000)this.result(cmdId,6);
      else if(p.query===undefined&&this.#host.ms-p.sent>=2000)this.#host.send({id:6,cmdId});
    }
  }
  queried(cmd:number){
    const p=this.#pending.get(cmd);
    if(p)p.query=this.#host.ms;
  }
}

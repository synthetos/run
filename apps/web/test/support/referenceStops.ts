import type { Scheduler } from '../../../../packages/pendant-wire/src/scheduler.ts';

type Request={opId:number;machine:number;target:number;start:number;phase:number};
export class ReferenceStops {
  #op=0;
  #active=new Map<number,Request>();
  readonly #queue:Scheduler;

  constructor(queue:Scheduler){this.#queue=queue;}

  press(action:number,machine:number,target:number,now:number){
    const old=this.#active.get(action);
    const repeat=old&&old.target===target&&old.machine===machine&&old.phase<2&&now-old.start<5000;
    const req=repeat?old:{opId:++this.#op,machine,target,start:now,phase:0};
    this.#active.set(action,req);
    this.#queue.offer('direct',{id:4,opId:req.opId,machine,action,target},now);
  }
  ack(opId:number,phase:number){
    for(const r of this.#active.values()){
      if(r.opId!==opId||r.phase>=2)continue;
      r.phase=phase;
      if(phase>=2)this.#queue.terminal(opId);
    }
  }
  failed(action:number,now:number){
    const r=this.#active.get(action);
    return !!r&&(r.phase===4||r.phase===6||r.phase<2&&now-r.start>=1000);
  }
}

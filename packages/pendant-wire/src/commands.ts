import type { Item } from './rotation.ts';

type Pending={value:Item;path:string;sent?:number;query?:Item;asked?:boolean};

export class Commands {
  #highest=0;
  #pending=new Map<number,Pending>();
  #times:number[]=[];

  offer(path:string,value:Item){
    const id=Number(value.cmdId);
    if(value.id===6){
      const p=this.#pending.get(id);
      if(!p||p.query)return 'ignored';
      p.query=value;
      return 'queued';
    }
    if(id<=this.#highest)return 'ignored';
    if(this.#pending.size>=8)return 'full';
    this.#highest=id;
    this.#pending.set(id,{path,value});
    return 'queued';
  }

  result(id:number){this.#pending.delete(id);}

  clear(){
    for(const [id,p] of this.#pending){
      if(p.sent===undefined)this.result(id);
      else if(!p.asked)delete p.query;
    }
  }

  take(path:string,now:number){
    const all=[...this.#pending.values()];
    const next=all.find(p=>p.sent===undefined);
    if(next?.path===path){
      next.sent=now;
      return next.value;
    }
    this.#times=this.#times.filter(t=>now-t<1000);
    if(this.#times.length>=2||all.filter(p=>p.asked).length>=4)return;
    const q=all.find(p=>p.path===path&&p.query&&!p.asked&&p.sent!==undefined&&now-p.sent>=2000);
    if(!q)return;
    q.asked=true;
    this.#times.push(now);
    return q.query;
  }
}

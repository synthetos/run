export type Item = {id:number} & Record<string,number|string|number[]>;
type Entry={value:Item;born:number;last:number};
const rank=(r:Item)=>r.id===17?4.5:Number(r.action);
function compare(a:Entry,b:Entry){
  return a.last-b.last||rank(a.value)-rank(b.value);
}

export class Rotation {
  #entries:Entry[]=[];
  #history:number[]=[];
  #next=0;
  #acks:Item[]=[];

  terminal(op:number){
    this.#entries=this.#entries.filter(e=>e.value.opId!==op);
  }

  confirm(arm:number){
    this.#entries=this.#entries.filter(e=>e.value.armId!==arm);
  }

  #live(now:number){
    this.#entries=this.#entries.filter(e=>e.value.id===17||now-e.born<5000);
    return this.#entries.filter(e=>this.#entries.length>1||e.value.id!==17||now-e.born<1000);
  }

  offer(r:Item,now:number){
    this.#live(now);
    const old=this.#entries.find(e=>rank(e.value)===rank(r)&&e.value.machine===r.machine);
    if(old){
      if(old.value.target===r.target&&old.value.armId===r.armId){
        return 'repeat';
      }
      if(Number(r.armId??r.opId)<Number(old.value.armId??old.value.opId))return 'ignored';
      this.#entries=this.#entries.filter(e=>e!==old);
    }
    this.#entries.push({value:r,born:now,last:-Infinity});
    return 'queued';
  }

  ack(r:Item){
    this.#acks=this.#acks.filter(a=>a.opId!==r.opId);
    this.#acks.push(r);
  }

  take(now:number){
    const live=this.#live(now);
    this.#history=this.#history.filter(t=>now-t<1000);
    const first=live.find(e=>e.last===-Infinity);
    if(first){
      if(live.every(e=>e.last===-Infinity))this.#next=Math.max(this.#next,now+100);
      first.last=now;
      return first.value;
    }
    if(this.#history.length>=10)return;
    const ack=this.#acks.pop();
    if(ack){
      this.#history.push(now);
      return ack;
    }
    const e=live.sort(compare)[0];
    if(!e||now<this.#next)return;
    this.#history.push(now);
    this.#next=now+100;
    e.last=now;
    return e.value;
  }
}

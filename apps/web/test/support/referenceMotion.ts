export class ReferenceMotion {
  #pointers=new Set<number>();
  #id=0;
  active:{id:number;wheel:boolean;count:number;start:number}|null=null;

  down(pointer:number,where:string,allowed:boolean,now:number){
    const free=this.#pointers.size===0;
    this.#pointers.add(pointer);
    if(free&&allowed&&where!=='outside'){
      this.active={id:++this.#id,wheel:where==='wheel',count:0,start:now};
    }
    return this.#pointers.size>1;
  }

  up(pointer:number){return this.#pointers.delete(pointer);}
  turn(detents:number){
    if(this.active?.wheel)this.active.count=(this.active.count+detents)>>>0;
  }

  fields(){
    const a=this.active;
    if(!a)return {id:1};
    return a.wheel?{id:3,gesture:a.id,count:a.count,axis:0,step:1}
      :{id:2,gesture:a.id,dir:1,feed:1000};
  }
}

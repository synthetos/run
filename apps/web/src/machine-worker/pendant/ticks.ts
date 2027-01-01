import {LinkQuality} from './linkQuality.ts';
type Hooks={release:()=>void;end:(reason:8)=>void};
type Echo={tickSeq:number;challenge:readonly number[]};
type Stamp={sentAt:number;g:number;challenge:readonly number[];seen:boolean};

// A book belongs to exactly one session. The path changes synchronously
// retire all of its stamps. A generation change retires authority only.
export class TickBook {
  readonly #hooks:Hooks;
  readonly #releaseListeners=new Set<()=>void>();
  onRelease(fn:()=>void){
    this.#releaseListeners.add(fn);
    return ()=>this.#releaseListeners.delete(fn);
  }
  readonly #stamps=new Map<number,Stamp>();
  readonly #quality:{at:number;age:number}[]=[];
  readonly #meter=new LinkQuality();
  #good={hold:false,wheel:false,command:false};
  #path=0;
  #up=false;
  #ended=false;
  #g=0;
  #reset=0;
  get reset(){return this.#reset;}
  #seq=0;
  #last=-Infinity;

  constructor(hooks:Hooks){this.#hooks=hooks;}

  path(gen:number,up:boolean){
    if(this.#ended || gen<this.#path) return;
    // A disconnect can retire the current generation. Only a new one can reopen.
    if(gen===this.#path && (up || !this.#up)) return;
    this.#path=gen;
    this.#up=up;
    this.clear();
  }

  get direct(){return this.#up && !this.#ended;}
  advance(){this.#g++;}
  raise(){
    this.advance();
    this.#hooks.release();
    for(const fn of this.#releaseListeners) fn();
  }
  clear(){
    this.#reset++;
    this.#stamps.clear();
    this.#quality.length=0;
    this.#good=this.#meter.observe([],0);
    this.raise();
  }
  #fail(){
    this.#ended=true;
    this.clear();
    this.#hooks.end(8);
    return null;
  }
  #active(path:number){
    return this.#up && !this.#ended && this.#path===path;
  }
  #expire(now:number){
    for(const [seq,stamp] of this.#stamps){
      if(now-stamp.sentAt<2000) break;
      this.#stamps.delete(seq);
    }
    while(this.#quality.length && now-this.#quality[0]!.at>=2000){
      this.#quality.shift();
    }
    this.#measure(now);
  }

  #measure(now:number){
    const was=this.#good;
    const pending:number[]=[];
    for(const stamp of this.#stamps.values()) if(!stamp.seen) pending.push(now-stamp.sentAt);
    const next=this.#meter.observe(this.#quality.map(sample=>sample.age),now,pending);
    this.#good=next;
    if((was.hold&&!next.hold)||(was.wheel&&!next.wheel)||(was.command&&!next.command)) this.raise();
  }

  quality(now:number){
    this.#expire(now);
    return {...this.#good};
  }
  samples(now:number){
    this.#expire(now);
    return this.#quality.map(sample=>sample.age);
  }

  echo(path:number,echo:Echo,now:number){
    if(!this.#active(path) || !echo.tickSeq) return null;
    if(echo.tickSeq>this.#seq) return this.#fail();
    this.#expire(now);
    const stamp=this.#stamps.get(echo.tickSeq);
    if(!stamp) return null;
    if(stamp.challenge.some((word,i)=>word!==echo.challenge[i])) return this.#fail();
    const age=now-stamp.sentAt;
    if(age<0) return this.#fail();
    if(!stamp.seen){
      stamp.seen=true;
      this.#quality.push({at:now,age});
      this.#measure(now);
    }
    return {age,sentAt:stamp.sentAt,current:stamp.g===this.#g};
  }

  tick(path:number,probe:number,now:number){
    if(!this.#active(path) || now-this.#last<40) return null;
    if(this.#seq===0xffffffff) return this.#fail();
    this.#expire(now);
    const challenge=Array.from(crypto.getRandomValues(new Uint32Array(2)));
    const tickSeq=++this.#seq;
    this.#last=now;
    if(this.#stamps.size>=64) this.#stamps.delete(this.#stamps.keys().next().value!);
    this.#stamps.set(tickSeq,{sentAt:now,g:this.#g,challenge:[...challenge],seen:false});
    return {id:64,tickSeq,probe,challenge};
  }
}

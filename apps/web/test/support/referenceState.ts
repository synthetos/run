import {checkState} from '../../../../packages/pendant-wire/src/index.ts';

export class ReferenceState {
  waiting=true;
  seq=0;
  machine=1;
  #info:{machine:number;axes:number;seq:number}|null=null;
  #age:{at:number;base:number}|null=null;
  #probes=new Map<number,number>();
  #probe=0;
  #tickAt=-Infinity;
  echo={tickSeq:0,challenge:[0,0]};

  probe(now:number){
    this.#probe=(this.#probe+1)&65535;
    this.#probes.set(this.#probe,now);
    return this.#probe;
  }
  tick(seq:number,probe:number,challenge:number[]){
    const at=this.#probes.get(probe);
    if(at===undefined||seq<=this.echo.tickSeq)return;
    this.#tickAt=at;
    this.echo={tickSeq:seq,challenge};
  }
  fresh(now:number,limit=250){return now-this.#tickAt<=limit;}

  info(machine:number,axes:number,seq:number){
    if(this.#info&&seq<=this.#info.seq)return;
    this.#info={machine,axes,seq};
    this.waiting=true;
  }
  status(seq:number,probe:number,base:number,fields:{machine:number;valid:number;x:number;y:number;z:number}){
    if(checkState({id:65,...fields},this.#info,0)!=='ok'){
      this.waiting=true;
      return false;
    }
    if(seq<=this.seq)return false;
    this.waiting=false;
    this.machine=fields.machine;
    this.seq=seq;
    const at=this.#probes.get(probe);
    this.#age=at!==undefined&&base!==65535&&(fields.valid&257)===257?{at,base}:null;
    return true;
  }

  suspend(){
    this.#age=null;
    this.#probes.clear();
    this.#tickAt=-Infinity;
    this.echo={tickSeq:0,challenge:[0,0]};
    this.waiting=true;
  }
  age(now:number){
    if(this.waiting||!this.#age)return null;
    return this.#age.base+Math.ceil(1001*(now-this.#age.at)/1000)+1;
  }
}

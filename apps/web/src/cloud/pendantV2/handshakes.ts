import type {Bytes} from './crypto.ts';

import { InvalidOffer } from './watchSession.ts';

// One budget for the lifetime of a paired phone in the LIVE host. Only a
// rejected peer message counts against the room, not a slow or closed link.
export class Handshakes {
  #starts:number[]=[];
  #failures:number[]=[];
  #pausedUntil=0;
  #room:Bytes|undefined;
  #cancel:(()=>void)|undefined;

  start(hash:Bytes){
    this.cancel();
    if(this.#room?.every((value,index)=>hash[index]===value)) return;
    this.#room=hash.slice();
    this.#failures=[];
    this.#pausedUntil=0;
  }

  cancel(){this.#cancel?.();}

  expired(now:number){
    return !this.#cancel && now-(this.#starts.at(-1)??-Infinity)>=60000 &&
      now-(this.#failures.at(-1)??-Infinity)>=600000;
  }

  #earliest(now:number,waitForSpacing:boolean){
    this.#starts=this.#starts.filter(at=>now-at<60000);
    const earliest=(this.#starts.at(-1)??-Infinity)+1000;
    if(!this.#room || this.#cancel || now<this.#pausedUntil || this.#starts.length>=5 ||
      (!waitForSpacing && now<earliest)) throw new Error('Handshake unavailable');
    return earliest;
  }

  async run<T>(accept:()=>Promise<T>,waitForSpacing=false,provisional=false):Promise<T>{
    const now=performance.now();
    const earliest=this.#earliest(now,waitForSpacing);
    let spacing:ReturnType<typeof setTimeout>|undefined;
    let reject!:(error:Error)=>void;
    const ended=new Promise<never>((_,fail)=>{reject=fail;});
    const timer=setTimeout(()=>reject(new Error('Handshake timeout')),10000);
    const cancel=()=>{
      clearTimeout(timer);
      this.#cancel=undefined;
      reject(new Error('Room ended'));
    };
    this.#cancel=cancel;
    try{
      // A restarted phone may arrive before the previous start is one second old.
      // Keep the same cancellation and deadline from receipt of message one.
      while(performance.now()<earliest){
        const delay=Math.ceil(earliest-performance.now());
        await Promise.race([new Promise<void>(done=>{spacing=setTimeout(done,delay);}),ended]);
        if(this.#cancel!==cancel) throw new Error('Room ended');
      }
      const at=performance.now();
      if(at-now>=10000) throw new Error('Handshake timeout');
      this.#starts.push(at);
      const result=await Promise.race([accept(),ended]);
      if(this.#cancel!==cancel) throw new Error('Room ended');
      if(performance.now()-now>=10000) throw new Error('Handshake timeout');
      return result;
    }catch(error){
      // A local knock has no account identity and must not lock out the paired phone.
      if(!provisional && error instanceof InvalidOffer && this.#cancel===cancel) this.#failed(performance.now());
      throw error;
    }finally{
      clearTimeout(spacing);
      clearTimeout(timer);
      if(this.#cancel===cancel) this.#cancel=undefined;
    }
  }

  #failed(now:number){
    this.#failures=this.#failures.filter(at=>now-at<600000);
    this.#failures.push(now);
    if(this.#failures.length>=3) this.#pausedUntil=now+300000;
  }
}

import type {StopSession} from '../stopService.ts';
import {workerJobRun} from './jobRun.ts';

type Result=ReturnType<StopSession['stopWritten']>;
type Pause={next:number;pending?:Result};
type Stop={run:number;result:Result};

// One instance per machine worker. A phone's port and its cross-tab copy use
// the same nonce. The page's own requests always bypass these maps.
export class PhoneWrites {
  readonly #device:StopSession;
  readonly #pauses=new Map<string,Pause>();
  readonly #jobs=new Map<string,Stop>();

  constructor(device:StopSession){this.#device=device;}

  write(nonce:string,intent:'feedhold'|'stopJob'):Result{
    const epoch=this.#device.snapshot.epoch;
    const key=epoch+':'+nonce;
    if(intent==='stopJob') return this.#stop(key);
    const slot:Pause=this.#pauses.get(key)??{next:0};
    if(slot.pending) return slot.pending;
    this.#pauses.set(key,slot);
    slot.pending=this.#pause(slot,epoch).finally(()=>{
      delete slot.pending;
      setTimeout(()=>{
        if(!slot.pending && this.#pauses.get(key)===slot && performance.now()>=slot.next)
          this.#pauses.delete(key);
      },101);
    });
    return slot.pending;
  }

  async #pause(slot:Pause,epoch:number){
    const delay=slot.next-performance.now();
    if(delay>0) await new Promise<void>(resolve=>setTimeout(resolve,Math.ceil(delay)));
    const current=this.#device.snapshot;
    if(current.epoch!==epoch || current.overlays.includes('LOST')) return false;
    slot.next=performance.now()+100;
    return this.#device.stopWritten('feedhold');
  }

  #stop(key:string):Result{
    const run=workerJobRun(this.#device);
    const active=this.#jobs.get(key);
    if(active?.run===run) return active.result;
    const result=this.#device.stopWritten('stopJob').finally(()=>{
      if(this.#jobs.get(key)?.result===result) this.#jobs.delete(key);
    });
    this.#jobs.set(key,{run,result});
    return result;
  }
}

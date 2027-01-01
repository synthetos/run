import type {StopSession} from '../stopService.ts';
import {workerJobRun} from './jobRun.ts';

type Result=ReturnType<StopSession['stopWritten']>;
type Slot={next:number;pending?:Result};

// One instance per machine worker. A phone's port and its cross-tab copy use
// the same nonce. The page's own requests always bypass these maps.
export class PhoneWrites {
  readonly #device:StopSession;
  readonly #slots=new Map<string,Slot>();

  constructor(device:StopSession){this.#device=device;}

  write(nonce:string,intent:'feedhold'|'stopJob'):Result{
    const epoch=this.#device.snapshot.epoch;
    // Pause and each target have independent clocks. Zero still sends Stop job.
    const run=intent==='stopJob'?workerJobRun(this.#device):null;
    const key=epoch+':'+nonce+':'+run;
    const slot:Slot=this.#slots.get(key)??{next:0};
    if(slot.pending) return slot.pending;
    this.#slots.set(key,slot);
    slot.pending=this.#send(slot,epoch,run).finally(()=>{
      delete slot.pending;
      setTimeout(()=>{
        if(!slot.pending && this.#slots.get(key)===slot && performance.now()>=slot.next)
          this.#slots.delete(key);
      },101);
    });
    return slot.pending;
  }

  async #send(slot:Slot,epoch:number,run:number|null){
    const delay=slot.next-performance.now();
    if(delay>0) await new Promise<void>(resolve=>setTimeout(resolve,Math.ceil(delay)));
    const current=this.#device.snapshot;
    if(current.epoch!==epoch || current.overlays.includes('LOST')) return false;
    // A job change while waiting must never turn an old press into a new target.
    if(run!==null){
      const active=workerJobRun(this.#device);
      if(run!==0 && active===0) return 'not-needed' as const;
      if(active!==run) return false;
    }
    slot.next=performance.now()+100;
    return run===null?this.#device.stopWritten('feedhold'):this.#device.stopWritten('stopJob',{origin:'phone'});
  }
}

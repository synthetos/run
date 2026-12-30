import {jobName} from './jobName.ts';
import type {JobInfo} from './jobDelivery.ts';

type Status = {machine:number;valid:number;jobRun:number};

// One projection per PC watch source, independent of session reconnects.
// Only the selected job's display fields survive this call.
export class JobProjection {
  #seq=0;
  #current: JobInfo|null=null;

  update({machine,valid,jobRun}:Status, file:string) {
    if(!(valid&8) || !jobRun) {
      this.#current=null;
      return null;
    }
    const fields=jobName(file);
    const old=this.#current;
    if(old && old.machine===machine && old.jobRun===jobRun &&
       old.name===fields.name && old.flags===fields.flags) return old;
    if(this.#seq===0xffffffff) throw new Error('JobInfo sequence exhausted');
    const record:JobInfo={id:72,seq:++this.#seq,machine,jobRun,...fields};
    this.#current=record;
    return record;
  }
}

export {JobDelivery} from './jobDelivery.ts';

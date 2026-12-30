import type {jobName} from './jobName.ts';

export type JobInfo = ReturnType<typeof jobName> & {id:72;seq:number;machine:number;jobRun:number};

// Per session. Call on projection changes, initial watch and the repeat clock.
export class JobDelivery {
  #seq=0;
  #next=0;
  take(record:JobInfo|null,now:number) {
    if(!record){
      this.#seq=0;
      return null;
    }
    const repeat=record.seq===this.#seq;
    if(repeat && now<this.#next) return null;
    this.#seq=record.seq;
    this.#next=now+2000;
    return {record,repeat};
  }
}

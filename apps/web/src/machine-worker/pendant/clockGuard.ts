// One clock pair for the whole machine. Sample before processing events,
// including poll replies, even when the scheduler has delayed a timer.
export class ClockGuard {
  #previous?:{now:number;wall:number};
  readonly #release:()=>void;
  constructor(release:()=>void){this.#release=release;}
  check(now:number,wall:number,due?:number){
    const last=this.#previous;
    this.#previous={now,wall};
    const jump=last && (now<last.now || Math.abs((wall-last.wall)-(now-last.now))>200);
    if(jump || (due!==undefined && now-due>50)){
      this.#release();
      return false;
    }
    return true;
  }
}

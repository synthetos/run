// The worker owns this policy for one peer across relay socket replacements.
// Both transport paths share the same effective grants.
export type Limits = Readonly<{
  caps:number; capX:number; capY:number; capZ:number; stepMax:number;
  wheelSteps:number; holdMs:number; maxHold:number; armIdle:number;
}>;

export type GrantSink = {
  // Disarm synchronously. The session assigns seq from its single event stream.
  disarm(event:{id:70;code:1;arg:2}):void;
  grants(record:Limits & {id:68;gen:number}):void;
};

// §3.14 and Appendix A: Watch, Pause, StopJob, OutputsOff.
const WATCH_AND_STOPS = 0b1111;
function restricted(caps:number):Limits {
  return {caps:caps & WATCH_AND_STOPS,capX:0,capY:0,capZ:0,stepMax:0,
    wheelSteps:0,holdMs:0,maxHold:0,armIdle:0};
}

export class PeerGrants {
  readonly #sink:GrantSink;
  #limited=false;
  #current:Limits|undefined;
  #gen=0;

  constructor(sink:GrantSink) { this.#sink=sink; }

  get caps() { return this.#current?.caps ?? 0; }

  set(request:Limits) {
    const next=this.#limited ? restricted(request.caps) : {...request};
    const prior=this.#current;
    if (prior && (Object.keys(next) as (keyof Limits)[]).every(key=>prior[key]===next[key])) return;
    this.#current=next;
    this.#publish();
  }

  signedOut() {
    if (this.#limited) return;
    this.#limited=true;
    if (this.#current) this.#current=restricted(this.#current.caps);
    this.#sink.disarm({id:70,code:1,arg:2}); // Disarmed, NotGranted
    this.#publish();
  }

  #publish() {
    if (this.#current) this.#sink.grants({...this.#current,id:68,gen:++this.#gen});
  }
}

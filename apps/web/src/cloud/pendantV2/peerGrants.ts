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
// After frame validation, before the normal machine and arming checks.
export function accepts(caps:number, path:'relay'|'rt'|'cmd', id:number) {
  if (id===4 || id===17 || id===1 || id===6) return true;
  if (path==='relay') return false;
  if (path==='rt') return (caps & ({2:16,3:64,5:256}[id] ?? 0))!==0;
  if (id===16) return (caps & 0x3f0)!==0;
  return (caps & ({18:32,19:128,21:512}[id] ?? 0))!==0;
}

function restricted(caps:number):Limits {
  return {caps:caps & WATCH_AND_STOPS,capX:0,capY:0,capZ:0,stepMax:0,
    wheelSteps:0,holdMs:0,maxHold:0,armIdle:0};
}

export class PeerGrants {
  readonly #sink:GrantSink;
  #limited=false;
  #ready=false;
  #pending:Limits|undefined;
  #current:Limits|undefined;
  #gen=0;

  constructor(sink:GrantSink) { this.#sink=sink; }

  get caps() { return this.#current?.caps ?? 0; }

  // A new numbered room must earn its own admission. Retain an existing
  // sign-out restriction and any initial request queued before first start.
  awaitingPeer() {
    this.#ready=false;
    this.#current=undefined;
  }

  joined() {
    this.#ready=true;
    const pending=this.#pending;
    this.#pending=undefined;
    if (pending) this.set(pending);
  }

  set(request:Limits) {
    if (!this.#ready) { this.#pending={...request}; return; }
    const next=this.#limited ? restricted(request.caps) : {...request};
    const prior=this.#current;
    if (prior && (Object.keys(next) as (keyof Limits)[]).every(key=>prior[key]===next[key])) return;
    this.#current=next;
    this.#publish();
  }

  signedOut() {
    if (this.#limited) return this.joined();
    this.#limited=true;
    if (this.#current) this.#current=restricted(this.#current.caps);
    this.#sink.disarm({id:70,code:1,arg:2}); // Disarmed, NotGranted
    this.#publish();
    this.joined();
  }

  #publish() {
    if (this.#current) this.#sink.grants({...this.#current,id:68,gen:++this.#gen});
  }
}

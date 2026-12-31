import { PcRoom } from './pcRoom.ts';
import { Handshakes } from './handshakes.ts';
import { browserPairs } from './browserPairs.ts';
import { PairBook } from './pairBook.ts';
import type { Bytes } from './crypto.ts';
import { accepts, type Limits } from './peerGrants.ts';

type Grant = { subject:string; pendantV2?:true };
type Events = ConstructorParameters<typeof PcRoom>[1];

// All handles and peer identifiers stay in the worker. The LIVE owner aborts
// the signal on loss of the machine lock, account change or shutdown.
class Host {
  readonly #limits=new Map<string,Handshakes>();
  readonly #rooms = new Map<string,{room:PcRoom; events:Events}>();
  readonly #subject:string;
  readonly #end:()=>void;
  #closed = false;
  #book:PairBook|undefined;

  constructor(subject:string, end:()=>void) {
    this.#subject = subject;
    this.#end = end;
  }

  // The lock owner's account scopes every read, commit and verification.
  // A retained book cannot authorize a new write after LIVE ends.
  get pairings(){
    if(this.#closed) throw new Error('Host ended');
    return this.#book ??=new PairBook(browserPairs(),'pc',()=>this.#closed?null:this.#subject);
  }

  add(id:string, events:Events) {
    if (this.#closed || !id || this.#rooms.has(id) || this.#rooms.size >= 4) return;
    const now=performance.now();
    for(const [key,limit] of this.#limits){
      if(!this.#rooms.has(key) && limit.expired(now)) this.#limits.delete(key);
    }
    const attempts=this.#limits.get(id) ?? new Handshakes();
    this.#limits.set(id,attempts);
    const room = new PcRoom(this.#subject,{
      ...(events.candidate?{candidate:events.candidate}:{}),
      frame:data=>events.frame(data),
      notice:value=>events.notice(value),
      disarm:event=>events.disarm(event),
      grants:record=>events.grants(record),
      retainDirect:()=>events.retainDirect?.()??false,
      ended:()=>{attempts.cancel();events.ended();},
      signedOut:()=>{
        const peers = [...this.#rooms.values()];
        this.close();
        for (const peer of peers) peer.events.signedOut();
      },
    });
    this.#rooms.set(id,{room,events});
    const current = () => this.#rooms.get(id)?.room === room;
    const allowed = (path:'relay'|'cmd'|'rt',recordId:number)=>current() && accepts(room.caps,path,recordId);
    return {
      start:async(hash:Bytes)=>{
        if(!current()) return;
        if(hash.length!==32) throw new RangeError();
        attempts.start(hash);
        await room.start(hash);
      },
      handshake:<T>(accept:()=>Promise<T>,waitForSpacing=false)=>current()
        ? attempts.run(accept,waitForSpacing,!!events.candidate):Promise.reject(new Error('Removed')),
      dispatchRelay<T extends {id:number}>(record:T,session:(r:T)=>void,control:(r:T)=>void){
        if(!current()) return false;
        if([35,36,37].includes(record.id)) session(record);
        else if(allowed('relay',record.id)) control(record);
        else return false;
        return true;
      },
      send:(bytes:Bytes)=> current() && room.send(bytes),
      get caps(){ return current() ? room.caps : 0; },
      accepts:allowed,
      // After authenticated decode, synchronously hand off to the machine gate.
      // Never cache a decision at channel open or before awaiting decryption.
      dispatchDirect<T extends {id:number}>(path:'cmd'|'rt',record:T,forward:(record:T)=>void) {
        if (!allowed(path,record.id)) return false;
        forward(record);
        return true;
      },
      setGrants:(limits:Limits)=>{ if (current()) room.setGrants(limits); },
      wake:()=>{ if (current()) room.wake(); },
    };
  }

  remove(id:string) {
    this.#limits.get(id)?.cancel();
    this.#rooms.get(id)?.room.stop();
    this.#rooms.delete(id);
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    for (const id of this.#rooms.keys()) this.remove(id);
    this.#end();
  }
}

export async function hostRooms(grant:Grant, live:AbortSignal, locks:LockManager|undefined,
  ready:(host:Host)=>void) {
  if (!locks || live.aborted || !grant.subject || grant.pendantV2 !== true) return;
  let holder:Host|undefined;
  try {
    await locks.request('synthetos-pendant:'+grant.subject,{mode:'exclusive',signal:live},async()=>{
      if (live.aborted) return;
      let finish!:()=>void;
      const done = new Promise<void>(resolve=>{finish=resolve;});
      const host = new Host(grant.subject,finish);
      holder = host;
      const close = () => host.close();
      live.addEventListener('abort',close,{once:true});
      try {
        ready(host);
        await done;
      } finally {
        live.removeEventListener('abort',close);
        close();
      }
    });
  } catch (error) {
    // Stealing a Web Lock rejects request() without cancelling its async callback.
    holder?.close();
    if (!live.aborted) throw error;
  }
}

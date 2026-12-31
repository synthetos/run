import { dialectById } from '@synthetos/protocol';

// One instance per machine worker. Only authenticated, decoded commands reach
// this boundary. Current and age come from TickBook, never from the phone.
export type ArmState = {
  staging:boolean; locked:boolean; safe:boolean; machine:number; epoch:number;
  motion:boolean; report:number;
};
type Peer = {
  kind:number; features:number; path:number; grant:number; caps:number;
  policy?:object; direct:boolean; quality:boolean; known:boolean;
};
type Arm = {
  cmdId:number; machine:number; grantGen:number; path:number;
  current:boolean; age:number; channel:string;
};
type Receipt = Readonly<{id:67;cmdId:number;result:number;reason:number}>;
type Hooks = {
  state():ArmState;
  release(session:string,reason:number):void;
  raise(session:string):void;
  result(session:string,receipt:Receipt):void;
  indicator(session:string|null):void;
};
type Phone = {
  session:string; read:(now:number)=>Peer; advance:()=>void; closed:boolean; through:number;
  highest:number; seen:Set<number>; replies:Map<number,Receipt>;
};
type Claim = {
  policy?:object; phone:Phone; arm:Arm; epoch:number; frame:number; active:number;
};
type Wait = {claim:Claim; deadline:number};
type Report = {seq:number;vel:number|null;qr:number|null};
const capacity=dialectById('tinyg-en')!.limits.plannerBlocks;
const reasons={pageMotion:13,settings:20,alarm:14,lost:15,freeze:15,resume:15,discarded:15,
  clock:10,protocol:24,stop:24} as const;

function boardRefusal(claim:Claim,state:ArmState){
  if(!state.locked) return 16;
  if(!state.machine || state.machine!==claim.arm.machine || state.epoch!==claim.epoch) return 5;
  return state.safe ? 0 : 15;
}

function authorization(claim:Claim,p:Peer,armed:boolean){
  // Only an existing owner may retain a slide across quality-only grant changes.
  // New and pending slides always need the actual published caps and generation.
  if(armed && claim.policy) return claim.policy===p.policy ? 0 : 2;
  if(p.grant!==claim.arm.grantGen || !(p.caps&16)) return 2;
  if(!armed && !p.quality) return 10;
  if(p.policy) claim.policy=p.policy;
  return 0;
}

function refusal(claim:Claim,state:ArmState,now:number,armed=false) {
  const {phone,arm}=claim;
  const p=phone.read(now);
  if(phone.closed || arm.cmdId<=phone.through) return 24;
  if(p.kind!==2 && p.kind!==3) return 12;
  if(!state.staging || (p.features&5)!==5) return 2;
  if(!p.direct || arm.channel!=='cmd' || !p.path || arm.path!==p.path) return 11;
  // Unsafe board state also narrows the published grant. Report the cause.
  const board=boardRefusal(claim,state);
  if(board) return board;
  const reason=authorization(claim,p,armed);
  if(reason) return reason;
  if(!p.known) return 17;
  return 0;
}

function receipt(cmdId:number,result:number,reason=0):Receipt {
  return Object.freeze({id:67,cmdId,result,reason});
}

function query(phone:Phone,id:number) {
  phone.highest=Math.max(id,phone.highest);
  return phone.replies.get(id) ?? receipt(id,id>phone.highest-1024 && !phone.seen.has(id) ? 4 : 6);
}

function remember(phone:Phone,id:number){
  phone.highest=id;
  phone.seen.add(id);
  for(const old of phone.seen){
    if(old>id-1024) break;
    phone.seen.delete(old);
  }
}

export class ArmGate {
  readonly #hooks:Hooks;
  #armed:Claim|null=null;
  #waiting:Wait|null=null;
  #lastReport=0;
  // A timeout cancels B's request, not the need to prove rest. Null means
  // motion is still ending, undefined means there is no outstanding barrier.
  #after:number|null|undefined;
  constructor(hooks:Hooks){this.#hooks=hooks;}

  open(session:string,read:(now:number)=>Peer,advance=()=>this.#hooks.raise(session)) {
    const phone:Phone={session,read,advance,closed:false,through:0,highest:0,seen:new Set(),replies:new Map()};
    return {
      arm:(arm:Arm,now:number)=>this.#arm(phone,arm,now),
      query:(id:number)=>query(phone,id),
      frame:(now:number)=>this.#frame(phone,now,false),
      applied:(now:number)=>this.#frame(phone,now,true),
      disarm:(id:number)=>this.#disarm(phone,id),
      close:()=>{phone.closed=true;this.#disarm(phone,0xffffffff);},
    };
  }

  #reply(c:Claim,result:number,reason=0) {
    const {phone,arm}=c;
    const answer=receipt(arm.cmdId,result,reason);
    phone.replies.set(arm.cmdId,answer);
    if(phone.replies.size>256){
      for(const [id,row] of phone.replies) if(row.result!==5){phone.replies.delete(id);break;}
    }
    this.#hooks.result(phone.session,answer);
    return answer;
  }

  #arm(phone:Phone,input:Arm,now:number) {
    this.check(now);
    if(input.cmdId<=phone.highest) return query(phone,input.cmdId);
    remember(phone,input.cmdId);
    const state=this.#hooks.state();
    const claim={phone,arm:{...input},epoch:state.epoch,frame:now,active:now};
    const reason=refusal(claim,state,now);
    if(reason) return this.#reply(claim,2,reason);
    if(!input.current || !(input.age>=0 && input.age<=1000)) return this.#reply(claim,3,3);
    if(this.#waiting || this.#armed?.phone===phone) return this.#reply(claim,2,4);
    if(!this.#armed){
      if(state.motion || this.#after!==undefined) return this.#reply(claim,2,4);
      return this.#accept(claim,now);
    }
    // Install the barrier before calling out. A feedhold can notify the
    // session synchronously. Only a subsequent report can prove rest.
    this.#waiting={claim,deadline:now+3000};
    this.#after=null;
    this.#release(9);
    if(this.#waiting?.claim!==claim) return query(phone,input.cmdId);
    this.check(now);
    return this.#waiting ? this.#reply(claim,5) : query(phone,input.cmdId);
  }

  #accept(c:Claim,now:number){
    this.#waiting=null;
    this.#armed=c;
    c.active=now;
    c.phone.advance();
    this.#hooks.indicator(c.phone.session);
    return this.#reply(c,1);
  }

  #release(reason:number){
    const c=this.#armed;
    if(!c) return;
    this.#armed=null;
    if(this.#hooks.state().motion) this.#after=null;
    this.#hooks.indicator(null);
    c.phone.advance();
    this.#hooks.release(c.phone.session,reason);
  }

  #cancel(reason:number){
    const c=this.#waiting?.claim;
    if(!c) return;
    this.#waiting=null;
    c.phone.advance();
    this.#reply(c,2,reason);
  }

  #disarm(phone:Phone,id:number){
    phone.through=Math.max(phone.through,id);
    const c=this.#armed ?? this.#waiting?.claim;
    if(c?.phone!==phone || c.arm.cmdId>id) return;
    this.#cancel(24);
    this.#release(24);
  }

  #frame(phone:Phone,now:number,applied:boolean){
    this.check(now);
    const c=this.#armed ?? this.#waiting?.claim;
    if(c?.phone!==phone) return;
    c.frame=now;
    if(applied && c===this.#armed) c.active=now;
  }

  lapse(event:keyof typeof reasons){
    this.#cancel(reasons[event]);
    this.#release(reasons[event]);
  }

  owner(now:number){
    this.check(now);
    return this.#armed?.phone.session ?? null;
  }

  #observeMotion(state:ArmState){
    if(this.#after===undefined) return;
    if(!state.motion){
      this.#after??=Math.max(state.report,this.#lastReport);
      return;
    }
    const restarted=this.#after!==null;
    this.#after=null;
    if(restarted) this.#cancel(reasons.pageMotion);
  }

  check(now:number) {
    const state=this.#hooks.state();
    this.#observeMotion(state);
    const c=this.#armed ?? this.#waiting?.claim;
    if(!c) return;
    const reason=refusal(c,state,now,c===this.#armed);
    if(reason || !(now>=c.frame && now-c.frame<2000 && now-c.active<300000)){
      this.#cancel(reason || 4);
      this.#release(reason || 24);
      return;
    }
    const wait=this.#waiting;
    if(!wait) return;
    if(now>=wait.deadline) return this.#cancel(4);
  }

  get needsRest(){return typeof this.#after==='number';}

  // A report that also ends motion cannot serve as the later proof.
  // Both fields must be present on this report, never a merged snapshot.
  report(row:Report,now:number){
    if(!Number.isSafeInteger(row.seq) || row.seq<=this.#lastReport) return this.check(now);
    this.#lastReport=row.seq;
    this.check(now);
    const w=this.#waiting;
    if(this.#after==null || row.seq<=this.#after || row.vel!==0 || row.qr!==capacity) return;
    this.#after=undefined;
    if(w) this.#accept(w.claim,now);
  }
}

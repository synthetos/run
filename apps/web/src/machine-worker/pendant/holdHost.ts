import {phoneMotionBuild,type MachineSession} from '@synthetos/machine';
import {ArmGate,type ArmState} from './armGate.ts';
import {ClockGuard} from './clockGuard.ts';
import {controlPhone} from './holdGrant.ts';
import {pendantReads} from './limits.ts';
import {phoneHolds,type Hold} from './phoneHolds.ts';

type Source=Parameters<typeof controlPhone>[1];
type Hooks=ConstructorParameters<typeof ArmGate>[0];
type Board=Pick<Hooks,'indicator'|'result'> & {
  now():number;wall():number;
  // Lock and safety changes plus the direct worker's 20 ms deadline.
  observe(listener:(due?:number)=>void):()=>void;
  read():Omit<ArmState,'motion'|'epoch'> & {axes:number};
};
type Client=Pick<Source,'session'|'ticks'|'send'|'repeat'> & {
  pendantId:string;n:number;kind:number;features:number;admitted():boolean;
  event(row:{id:70;code:1|2|10|11;arg:number}):void;
};
type Host={
  board:Board;gate:ArmGate;device:MachineSession;reads:ReturnType<typeof pendantReads>;
  check(due?:number):boolean;
};

function read(host:Host,c:Client){
  const {device,board,reads}=host;
  const {axes,locked,safe,staging}=board.read();
  const keys=(['x','y','z'] as const).filter((_,i)=>axes&(1<<i));
  const override=device.snapshot.overrides;
  return {axes,locked,safe,staging,firmware:phoneMotionBuild(device.state),kind:c.kind,features:c.features,admitted:c.admitted(),
    direct:c.ticks.direct,quality:true,revision:device.state.settingWrite?.id??0,
    overridePending:override?.busy===true || override?.standing.feed==null,percent:override?.standing.feed??0,limits:reads.forAxes(keys)};
}

function connect(host:Host,c:Client){
  const {gate,device,board,check}=host;
  const peer=controlPhone(gate,{...c,read:()=>read(host,c),now:board.now});
  const hold=phoneHolds(peer,{
    pendantId:c.pendantId,n:c.n,now:board.now,machine:()=>board.read().machine,
    request:row=>device.request(row),
    written(row){
      // The reducer can finish before its observer retires the gesture.
      const state=device.state;
      if(!state.motion && !state.overlays.includes('LOST')) return;
      return device.stopWritten(row);
    },
    notify(gesture,reason){
      if(reason==='ended') c.event({id:70,code:11,arg:gesture});
      else c.event({id:70,code:10,arg:reason==='late'?23:reason==='refused'?8:reason});
    },
  });
  function update(){
    const motion=device.state.motion;
    const id=motion?.jogOwner;
    if(typeof id==='object' && id.n===c.n && id.pendantId===c.pendantId && motion?.phase!=='feed'){
      const cause=motion?.phoneRefusal;
      hold.stopped(cause==='slowBoard'?19:cause==='late'?10:undefined);
    }
    hold.check();
  }
  return {
    update,event:c.event,end:hold.end,get gesture(){return hold.gesture;},clear:()=>c.ticks.clear(),close:peer.close,release:hold.release,
    disarm:peer.disarm,query:peer.query,
    path(gen:number,up:boolean){check();peer.path(gen,up,board.now());},
    received(){if(check()) peer.frame(board.now());},
    arm(row:Parameters<typeof peer.arm>[0],gen:number){
      if(check()) return peer.arm(row,gen,board.now());
      return undefined;
    },
    receive(row:Hold,path:number){
      if(!check()) return;
      peer.frame(board.now());
      hold.receive(row,path);
    },
  };
}

// Isolated composition for one machine. No live port installs this adapter.
export function holdHost(device:MachineSession,board:Board,sharedReads?:Host['reads']){
  const clients=new Map<string,ReturnType<typeof connect>>();
  const reads=sharedReads??pendantReads(device);
  function release(id:string,reason:number){
    const jog=device.state.motion?.jog;
    const slow=jog?.phone && board.now()>jog.phone.due+50;
    clients.get(id)?.event({id:70,code:reason===13?2:1,arg:reason});
    clients.get(id)?.end(slow?(jog.sent?10:19):'ended');
  }
  const gate=new ArmGate({
    state:()=>({...board.read(),epoch:device.state.epoch,motion:!!device.state.motion}),
    release,raise:id=>clients.get(id)?.clear(),
    indicator:board.indicator,result:board.result,
  });
  const clock=new ClockGuard(()=>{
    gate.lapse('clock');
    for(const c of clients.values()) c.clear();
  });
  let checking=false;
  function check(due?:number){
    if(checking) return false;
    checking=true;
    try{
      const now=board.now();
      const poll=device.state.motion?.jog?.phone?.due;
      const deadline=poll===undefined?due:Math.min(poll,due??Infinity);
      const valid=clock.check(now,board.wall(),deadline);
      for(const c of clients.values()) c.update();
      gate.check(now);
      return valid;
    }finally{checking=false;}
  }
  const unsubscribe=device.subscribe(()=>check());
  const detach=board.observe(check);
  function open(c:Client){
    if(clients.has(c.session)) throw new Error('Duplicate session');
    const client=connect({board,gate,device,reads,check},c);
    clients.set(c.session,client);
    return {...client,get gesture(){return client.gesture;},close(){
      if(clients.get(c.session)!==client) return;
      client.close();
      clients.delete(c.session);
    }};
  }
  return {open,check,get needsRest(){return gate.needsRest;},lapse:(reason:Parameters<typeof gate.lapse>[0])=>gate.lapse(reason),
    report(row:Parameters<typeof gate.report>[0]){
      if(check()) gate.report(row,board.now());
    },
    dispose(){
      unsubscribe();
      detach();
      if(!sharedReads) reads.close();
      for(const c of clients.values()) c.close();
      clients.clear();
    }};
}

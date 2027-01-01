import {admission as localAdmission} from './admission.ts';
import type {Route} from './relayStops.ts';
import type {Local,Pair,Snapshot} from '../cloud/pendantV2/pairStore.ts';
import type {Bytes} from '../cloud/pendantV2/crypto.ts';
import {confirmWatch,watchRoom} from '../cloud/pendantV2/watchSession.ts';
import {reports,watchLink,type Owner} from './watchLink.ts';

const limits={caps:1,capX:0,capY:0,capZ:0,stepMax:0,wheelSteps:0,holdMs:0,maxHold:0,armIdle:0};
type Link=Awaited<ReturnType<typeof watchLink>>;
type Context={
  owner:Owner;
  route:Route|undefined;
  hub:ReturnType<typeof reports>;
  advance:(id:string,n:number)=>Promise<Pair>;
};

async function notifyRemoval(link:Link){
  // The durable delete already succeeded. A lost socket cannot undo it.
  try{await link.send({id:83,reason:2});}catch{ /* No pairing for a later join. */ }
}

// A local pairing currently permits relay watching and the two stops only.
function watchCapabilities(peer:Pair,route:Context['route']){
  return peer.computerApproved ? {direct:false,control:false} : {direct:route?.direct,control:route?.control};
}

async function openLink({ctx,local,peer,room}:{ctx:Context;local:Local;peer:Pair;room:NonNullable<ReturnType<Owner['add']>>},bytes:Bytes,
  hooks:{reply(response:Bytes):Bytes;fail():void;attach(active:Link):boolean}){
  const {direct,control}=watchCapabilities(peer,ctx.route);
  const accepted=await (await watchRoom(local,peer)).accept(bytes,direct,control);
  const active=await watchLink({...accepted.keys,features:accepted.features},room,ctx.hub,hooks.fail);
  if(!hooks.attach(active)){active.close();throw new Error('Ended');}
  if(!room.send(hooks.reply(accepted.response))) throw new Error('Closed');
  return {active,features:accepted.features,session:accepted.session,hello:await active.hello};
}

function admissions(){
  let admitted=false,revoked=false;
  let route:ReturnType<Route['open']>|undefined;
  return {
    get restricted(){return revoked;},
    revoke(){revoked=true;route?.admit(false);},
    reset(){admitted=false;route=undefined;},
    start(link:Link,probe:number,endpoint:typeof route,onMachine:()=>void){
      route=endpoint;
      link.start(probe,route,onMachine);
      route?.admit(admitted && !revoked);
    },
    join(notice:string,grant:()=>void){
      if(notice!=='peer-joined' || admitted || revoked) return;
      admitted=true;
      grant();
      route?.admit(true);
    },
  };
}

function joinedNotice(gate:ReturnType<typeof localAdmission>|undefined,admission:ReturnType<typeof admissions>,
  restricted:()=>void,grant:()=>void){
  return (value:string)=>{
    if(value!=='peer-joined') return;
    gate?.joined();
    if(admission.restricted) restricted();
    admission.join(value,grant);
  };
}

function watchPeer(ctx:Context,local:Local,peer:Pair){
  let closed=false,busy=false,confirmed=false,controlled=false;
  let epoch=0,number=peer.n;
  let link:Link|undefined;
  let grants:unknown;
  const admission=admissions();
  // An attached relay gate handles Pause and Stop job. Outputs remain unavailable.
  const available=ctx.route?{...limits,caps:7}:limits;
  const gate=peer.computerApproved?localAdmission(()=>reset(false)):undefined;
  const room=ctx.owner.add(peer.id,{
    ...(gate?{candidate:gate.message}:{}),
    retainDirect:()=>!!confirmed && !!link?.relayLost(),
    frame,ended:()=>reset(false),signedOut:close,
    disarm:admission.revoke,
    notice:joinedNotice(gate,admission,()=>publish(link),()=>room?.setGrants(available)),
    grants(row){grants=row;publish(link);},
  });
  function publish(target:Link|undefined){
    if(controlled || !target || target!==link || !confirmed || !grants) return;
    void target.send(grants).catch(()=>{if(link===target) reset(true);});
  }
  async function dial(){
    if(closed || !room) return;
    const token=epoch;
    const offer=await watchRoom(local,peer);
    if(token!==epoch) return;
    number=peer.n;
    grants=undefined;
    await room.start(offer.hash);
    if(token===epoch) room.setGrants(available);
  }
  function reset(force:boolean){
    epoch++;
    gate?.clear();
    grants=undefined;
    link?.close();
    link=undefined;
    busy=confirmed=controlled=false;
    admission.reset();
    if(!closed && (force || number!==peer.n)) void dial().catch(close);
  }
  function close(){
    if(!closed){closed=true;reset(false);}
  }
  async function run(bytes:Bytes,token:number){
    const {active,features,session,hello}=await room!.handshake(()=>openLink({ctx,local,peer,room:room!},bytes,{
      reply:response=>gate?gate.reply(response):response,
      fail:()=>{if(epoch===token) reset(!gate || confirmed);},
      attach:active=>{if(token!==epoch) return false;link=active;return true;},
    }),true);
    if(token!==epoch) return;
    const probe=await confirmWatch(number,hello,async n=>{
      if(gate) await gate.confirm();
      if(token!==epoch) throw new Error('Retired');
      peer=await ctx.advance(peer.id,n);
      if(token!==epoch){reset(true);throw new Error('Ended');}
    },active.send);
    if(token!==epoch) return;
    confirmed=true;
    // Stop kind is for the viewer only. Keep the machine's capability set unchanged.
    const machineFeatures=features & ~32;
    controlled=machineFeatures===5;
    publish(active);
    const route=ctx.route?.open({session,features:machineFeatures,pendantId:peer.id,n:number,clientKind:peer.kind},
      active.send,()=>{if(token===epoch) reset(true);});
    // Older viewers discarded Grants before MachineInfo. Only replay the room grant for viewers.
    admission.start(active,probe,route,()=>{if(ctx.route) publish(active);});
  }
  function frame(bytes:Bytes){
    if(closed) return;
    if(bytes.length!==91){link?.receive(bytes);return;}
    if(busy) return;
    busy=true;
    const token=epoch;
    void run(bytes,token).catch(()=>{if(token===epoch) reset(!!link && (!gate || confirmed));});
  }
  async function removed(){
    closed=true;
    if(confirmed && link) await notifyRemoval(link);
    reset(false);
  }
  return {dial,close,removed};
}

export function watchHost(owner:Owner,post:(mark:number)=>void,rejected:()=>void=()=>{},route?:Route){
  const hub=reports(post,rejected);
  const peers=new Map<string,ReturnType<typeof watchPeer>>();
  let closed=false;
  // Invalidate snapshots already being walked before waiting for durable deletion.
  const removing=new Set<string>();
  let tail=Promise.resolve();
  function advance(id:string,n:number){
    const save=tail.then(()=>owner.pairings.saveCounter(id,n,Date.now()));
    tail=save.then(()=>{},()=>{});
    return save;
  }
  async function restore(data:Snapshot|null){
    if(!data || closed) return;
    for(const peer of data.peers){
      if(!peer || peer.state!=='confirmed' || peer.kind===1 || removing.has(peer.id) || peers.has(peer.id)) continue;
      const current=watchPeer({owner,hub,advance,route},data.local,peer);
      peers.set(peer.id,current);
      try{await current.dial();}
      catch{
        current.close();
        owner.remove(peer.id);
        peers.delete(peer.id);
      }
      if(closed) return;
    }
  }
  async function removed(id:string){
    removing.add(id);
    const peer=peers.get(id);
    if(!peer) return;
    await peer.removed();
    owner.remove(id);
    peers.delete(id);
  }
  async function remove(id:string){
    if(closed) throw new Error('Closed');
    removing.add(id);
    const drop=tail.then(()=>owner.pairings.remove(id));
    tail=drop.catch(()=>{});
    try{await drop;}
    catch(error){
      // A failed read-back may follow a successful commit. Keep stale restores blocked.
      const data=await owner.pairings.load(Date.now()).catch(()=>null);
      if(!data || data.peers.some(p=>p.id===id)){
        removing.delete(id);
        throw error;
      }
    }
    await removed(id);
  }
  return {restore,remove,removed,publish:hub.publish,close(){
    closed=true;
    for(const [id,peer] of peers){peer.close();owner.remove(id);}
    peers.clear();
    hub.close();
  }};
}

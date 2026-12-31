import {admission} from './admission.ts';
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

async function acceptPeer(ctx:Context,local:Local,peer:Pair,bytes:Bytes){
  return (await watchRoom(local,peer)).accept(bytes,ctx.route?.direct);
}

function watchPeer(ctx:Context,local:Local,peer:Pair){
  let closed=false,busy=false,confirmed=false;
  let epoch=0,number=peer.n;
  let link:Link|undefined;
  let grants:unknown;
  const available=ctx.route?{...limits,caps:7}:limits;
  const gate=peer.computerApproved?admission(()=>reset(false)):undefined;
  const room=ctx.owner.add(peer.id,{
    ...(gate?{candidate:gate.message}:{}),
    retainDirect:()=>!!confirmed && !!link?.relayLost(),
    frame,ended:()=>reset(false),signedOut:close,disarm(){},
    notice(value){if(value==='peer-joined'){gate?.joined();room?.setGrants(available);}},
    grants(row){grants=row;publish(link);},
  });
  function publish(target:Link|undefined){
    if(!target || target!==link || !confirmed || !grants) return;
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
    busy=confirmed=false;
    if(!closed && (force || number!==peer.n)) void dial().catch(close);
  }
  function close(){if(!closed){closed=true;reset(false);}}
  async function open(bytes:Bytes,token:number){
    const accepted=await acceptPeer(ctx,local,peer,bytes);
    const active=await watchLink({...accepted.keys,features:accepted.features},room!,ctx.hub,()=>{
      if(epoch===token) reset(!gate || confirmed);
    });
    if(token!==epoch){active.close();throw new Error('Ended');}
    link=active;
    if(!room!.send(gate?gate.reply(accepted.response):accepted.response)) throw new Error('Closed');
    return {active,features:accepted.features,session:accepted.session,hello:await active.hello};
  }
  async function run(bytes:Bytes,token:number){
    const {active,features,session,hello}=await room!.handshake(()=>open(bytes,token),true);
    if(token!==epoch) return;
    const probe=await confirmWatch(number,hello,async n=>{
      if(gate) await gate.confirm();
      if(token!==epoch) throw new Error('Retired');
      peer=await ctx.advance(peer.id,n);
      if(token!==epoch){reset(true);throw new Error('Ended');}
    },active.send);
    if(token!==epoch) return;
    confirmed=true;
    publish(active);
    active.start(probe,ctx.route?.open({session,features,pendantId:peer.id,n:number,clientKind:peer.kind},
      active.send,()=>{if(token===epoch) reset(true);}),()=>{
      // Older phones discarded Grants before MachineInfo. Repeat the current generation once.
      if(ctx.route) publish(active);
    });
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

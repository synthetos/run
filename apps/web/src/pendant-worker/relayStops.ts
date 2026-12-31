import {pack,unpack} from '../../../../packages/pendant-wire/src/packing.ts';

const relay={channel:'relay',features:0,axes:7} as const;
type Peer={session:string;pendantId:string;clientKind:number;n:number;features?:number};
type Send=(row:unknown)=>Promise<void>;
type Row={id:number;machine?:unknown;target?:unknown;opId?:unknown;action?:unknown;phase?:number;applied?:number};
type Direct={tick:(gen:number,row:Row)=>void;network:()=>void};
type Consumer=Direct & {pendantId:string;receipt:(row:Row)=>void;fail:()=>void};
export type Route=ReturnType<typeof relayStops>;

type Channel=Pick<BroadcastChannel,'postMessage'>;
export function pauseChannel(){
  try{return new BroadcastChannel('synthetos-machine-stop');}
  catch{return null;}
}

function secondRoute(session:string,channel:Channel|null){
  let high=0;
  return (opId:number)=>{
    if(!channel || opId<=high) return;
    high=opId;
    const id='p.'+session.slice(0,16)+'.'+opId;
    try{channel.postMessage({v:1,kind:'stop-request',id,action:'pause'});}
    catch{ /* The port still delivers, and only its receipt reaches the phone. */ }
  };
}

function progress(){
  const phases=new Map<number,number>();
  return (id:number,phase:number)=>{
    const prior=phases.get(id);
    if(prior && prior!==1 && prior!==phase){
      if(!(prior===4 && phase===2) && !(prior===2 && phase===3)) return false;
    }
    phases.set(id,phase);
    if(phases.size>1024) phases.delete(phases.keys().next().value!);
    return true;
  };
}

type Listed={id:string;name:string;lastUsedAt:number};

// The page receives one consistent view with row keys local to this list.
// Neither the pairing handle nor the session nonce needs to leave this worker.
function selection(clients:Map<string,Consumer>,changed:()=>void){
  let current:string|null=null;
  function indicator(session:string|null){
    if(current===session) return;
    current=session;
    changed();
  }
  function phones(peers:readonly Listed[]){
    const id=current===null?undefined:clients.get(current)?.pendantId;
    const rows=peers.map(({name,lastUsedAt},index)=>({name,lastUsedAt,phone:String(index)}));
    const index=peers.findIndex(peer=>peer.id===id);
    const owner=current===null?null:rows[index]?.phone??'unknown';
    return {rows,owner};
  }
  return {indicator,phones,drop(session:string){if(current===session) indicator(null);}};
}

export function relayStops(port:MessagePort,channel:Channel|null=null,changed=()=>{}){
  let page:(()=>MessagePort)|undefined;
  const clients=new Map<string,Consumer>();
  const view=selection(clients,changed);
  function deliverTick(client:Consumer,gen:number,bytes:Uint8Array){
    const tick=unpack({...relay,from:'pc',channel:'rt',features:4},bytes)?.[0];
    if(tick?.id===64) client.tick(gen,tick);
  }
  port.onmessage=({data})=>{
    const client=clients.get(data?.session);
    if(!client) return;
    if(data.kind==='close') return client.fail();
    if(data.kind==='send' && data.channel==='rt' && data.class==='state'){
      return deliverTick(client,data.pathGen,data.bytes);
    }
    if(data.kind!=='send' || data.class!=='stop' || data.channel!=='relay') return;
    const ack=unpack({...relay,from:'pc'},data.bytes)?.[0];
    if(ack?.id===66) client.receipt(ack);
  };
  function open(peer:Peer,send:Send,fail:()=>void){
    const {session}=peer;
    const pause=secondRoute(session,channel);
    const accept=progress();
    const pending=new Map<number,ReturnType<typeof setTimeout>>();
    function receipt(row:Row){
      const id=Number(row.opId);
      if('phase' in row && row.phase!==1){
        clearTimeout(pending.get(id));
        pending.delete(id);
      }
      if(!accept(id,Number(row.phase))) return;
      void send(row).catch(fail);
    }
    function request(row:Row){
      if(!clients.has(session) || row.id!==4 || (row.action!==1 && row.action!==4)) return;
      const bytes=pack({...relay,from:'phone'},[row]);
      const opId=Number(row.opId);
      if(!bytes) return fail();
      if(row.action===1) pause(opId);
      if(!pending.has(opId)){
        if(pending.size>=1024) return fail();
        pending.set(opId,setTimeout(()=>{
          receipt({id:66,opId,phase:4,applied:0});
        },300));
      }
      port.postMessage({kind:'records',session,channel:'relay',pathGen:1,bytes});
    }
    const direct:Direct={tick(){},network(){}};
    clients.set(session,{pendantId:peer.pendantId,receipt,fail,tick:(g,r)=>direct.tick(g,r),network:()=>direct.network()});
    port.postMessage({...peer,kind:'open',features:peer.features??0,choices:0});
    return {request,direct,page:peer.features===4?page:undefined,
      state(pathGen:number,up:boolean,relay:boolean){
        port.postMessage({kind:'path',session,pathGen,direct:up,relay});
      },
      keep(pathGen:number,row:Row){
        const bytes=pack({...relay,channel:'rt',features:4,from:'phone'},[row]);
        if(bytes) port.postMessage({kind:'records',session,channel:'rt',pathGen,bytes});
      },
      close(){
      clients.delete(session);
      view.drop(session);
      for(const timer of pending.values()) clearTimeout(timer);
      pending.clear();
      port.postMessage({kind:'close',session,reason:1});
    }};
  }
  function event(value:unknown){
    if(value==='network') for(const c of clients.values()) c.network();
    if(value==='freeze'||value==='resume'||value==='discarded') port.postMessage({kind:'page',event:value});
  }
  return {open,event,phones:view.phones,indicator:view.indicator,enable(factory:()=>MessagePort){page=factory;},get direct(){return !!page;}};
}

import {pack,unpack} from '../../../../packages/pendant-wire/src/packing.ts';

const relay={channel:'relay',features:0,axes:7} as const;
type Peer={session:string;pendantId:string;clientKind:number;n:number;features?:number};
type Send=(row:unknown)=>Promise<void>;
type Row={id:number;code?:number;arg?:number;machine?:unknown;target?:unknown;opId?:unknown;action?:unknown;phase?:number;applied?:number};
type Direct={output:(row:Row,repeat:boolean)=>void;tick:(gen:number,row:Row)=>void;network:()=>void};
type Consumer=Direct & {gesture:number;pendantId:string;receipt:(row:Row)=>void;fail:()=>void};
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
  let current:string|null=null,needsFirmware=false;
  let listed:readonly Listed[]=[];
  function firmware(old:boolean){needsFirmware=old;changed();}
  function show(peers:readonly Listed[]){
    listed=peers.map(({id,name,lastUsedAt})=>({id,name,lastUsedAt}));
    changed();
    return phones(peers).rows;
  }
  function report(){
    return {kind:'phoneControl',owner:phones(listed).owner,needsFirmware};
  }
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
  return {indicator,phones,show,report,firmware,owns:(id:string)=>current===id,drop(session:string){if(current===session) indicator(null);}};
}

function listen(port:MessagePort,clients:Map<string,Consumer>,view:ReturnType<typeof selection>){
  function deliverTick(client:Consumer,gen:number,bytes:Uint8Array){
    const tick=unpack({...relay,from:'pc',channel:'rt',features:4},bytes)?.[0];
    if(tick?.id===64) client.tick(gen,tick);
  }
  function command(client:Consumer,data:{bytes:Uint8Array;channel:'cmd'|'rt'}){
    const row=unpack({...relay,from:'pc',channel:data.channel,features:5},data.bytes)?.[0];
    if(row && (row.id===67 || row.id===68)) client.output(row,data.channel==='rt');
  }
  port.onmessage=({data})=>{
    if(!data) return;
    if(data.kind==='firmware') return view.firmware(data.needsFirmware===true);
    if(data.kind==='owner') return view.indicator(data.session);
    const client=clients.get(data.session);
    if(!client) return;
    if(data.kind==='gesture'){client.gesture=data.gesture;return;}
    if(data.kind==='event') return client.output({id:70,code:data.code,arg:data.arg},false);
    if(data.kind==='close') return client.fail();
    if(data.kind!=='send') return;
    if(data.class==='command') return command(client,data);
    if(data.channel==='rt' && data.class==='state'){
      return deliverTick(client,data.pathGen,data.bytes);
    }
    if(data.class==='stop' && data.channel==='relay') deliverReceipt(client,data.bytes);
  };
  function deliverReceipt(client:Consumer,bytes:Uint8Array){
    const ack=unpack({...relay,from:'pc'},bytes)?.[0];
    if(ack?.id===66) client.receipt(ack);
  }
}

export function relayStops(port:MessagePort,channel:Channel|null=null,changed=()=>{}){
  let control=false;
  let page:(()=>MessagePort)|undefined;
  const clients=new Map<string,Consumer>();
  const view=selection(clients,changed);
  listen(port,clients,view);
  function open(peer:Peer,send:Send,fail:()=>void){
    const {session}=peer;
    const enabled=control && peer.features===5;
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
      if(!clients.has(session) || row.id!==4 || (row.action!==1 && row.action!==4 && !(enabled && (row.action===2 || row.action===3)))) return;
      const bytes=pack({...relay,features:enabled?5:0,from:'phone'},[row]);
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
    const direct:Direct={output(){},tick(){},network(){}};
    let admitted=false,up=0;
    function admission(){
      if(enabled && up) port.postMessage({kind:'admission',session,pathGen:up,allowed:admitted});
    }
    clients.set(session,{gesture:0,output:(r,b)=>direct.output(r,b),pendantId:peer.pendantId,receipt,fail,tick:(g,r)=>direct.tick(g,r),network:()=>direct.network()});
    port.postMessage({...peer,kind:'open',features:peer.features??0,choices:0});
    return {request,direct,page:peer.features===4 || enabled?page:undefined,
      status(){
        const gesture=clients.get(session)?.gesture??0;
        return enabled?{gate:view.owns(session)?gesture?3:2:1,gesture}:undefined;
      },
      admit(value:boolean){admitted=value;admission();},
      ready(gen:number){if(gen!==up){up=gen;admission();}},
      received(){if(enabled) port.postMessage({kind:'received',session});},
      record(channel:'relay'|'cmd'|'rt',pathGen:number,row:Row){
        if(!enabled || ![2,6,16,17].includes(row.id)) return;
        const bytes=pack({...relay,channel,features:5,from:'phone'},[row]);
        if(bytes) port.postMessage({kind:'records',session,channel,pathGen,bytes});
      },
      state(pathGen:number,connected:boolean,relay:boolean){
        if(!connected) up=0;
        port.postMessage({kind:'path',session,pathGen,direct:connected,relay});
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
  return {open,event,show:view.show,report:view.report,phones:view.phones,indicator:view.indicator,enable(factory:()=>MessagePort,enabled=false){page=factory;control=enabled;},get control(){return control;},get direct(){return !!page;}};
}

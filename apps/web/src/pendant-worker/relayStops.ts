import {pack,unpack} from '../../../../packages/pendant-wire/src/packing.ts';

const relay={channel:'relay',features:0,axes:7} as const;
type Peer={session:string;pendantId:string;clientKind:number;n:number};
type Send=(row:unknown)=>Promise<void>;
type Row={id:number;opId?:unknown;action?:unknown;phase?:number;applied?:number};
type Consumer={receipt:(row:Row)=>void;fail:()=>void};
export type Route=ReturnType<typeof relayStops>;

export function relayStops(port:MessagePort){
  const clients=new Map<string,Consumer>();
  port.onmessage=({data})=>{
    const client=clients.get(data?.session);
    if(!client) return;
    if(data.kind==='close') return client.fail();
    if(data.kind!=='send' || data.class!=='stop' || data.channel!=='relay') return;
    const ack=unpack({...relay,from:'pc'},data.bytes)?.[0];
    if(ack?.id===66) client.receipt(ack);
  };
  function open(peer:Peer,send:Send,fail:()=>void){
    const {session}=peer;
    const pending=new Map<number,ReturnType<typeof setTimeout>>();
    function receipt(row:Row){
      const id=Number(row.opId);
      if('phase' in row && row.phase!==1){
        clearTimeout(pending.get(id));
        pending.delete(id);
      }
      void send(row).catch(fail);
    }
    function request(row:Row){
      if(!clients.has(session) || row.id!==4 || (row.action!==1 && row.action!==4)) return;
      const bytes=pack({...relay,from:'phone'},[row]);
      const opId=Number(row.opId);
      if(!bytes) return fail();
      if(!pending.has(opId)){
        if(pending.size>=1024) return fail();
        pending.set(opId,setTimeout(()=>{
          receipt({id:66,opId,phase:4,applied:0});
        },300));
      }
      port.postMessage({kind:'records',session,channel:'relay',pathGen:1,bytes});
    }
    clients.set(session,{receipt,fail});
    port.postMessage({...peer,kind:'open',features:0,choices:0});
    return {request,close(){
      clients.delete(session);
      for(const timer of pending.values()) clearTimeout(timer);
      pending.clear();
      port.postMessage({kind:'close',session,reason:1});
    }};
  }
  return {open};
}

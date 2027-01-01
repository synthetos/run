import {pack} from '../../../../../packages/pendant-wire/src/packing.ts';
import type {Input,bindControlPort} from './port.ts';
import type {ControlOptions,controlBoard} from './controlBoard.ts';
import type {TickBook} from './ticks.ts';

type Post=ReturnType<typeof bindControlPort>['post'];
type Host=NonNullable<ReturnType<typeof controlBoard>['host']>;
type Peer=ReturnType<Host['open']>;
type Opening=Extract<Input,{kind:'open'}>;
type Receipt=Parameters<ControlOptions['result']>[1];
type Entry={open:Opening;book:TickBook;path:number;allowed:boolean;direct:boolean;
  peer?:Peer;host?:Host;gesture:number;answer?:Receipt;retired?:boolean};

function command(post:Post,session:string,row:unknown,channel:'rt'|'cmd'='cmd'){
  const bytes=pack({from:'pc',axes:7,features:5,channel},[row]);
  if(bytes) post({kind:'send',class:'command',session,channel,bytes});
  else post({kind:'close',session,reason:1});
}

function attach(e:Entry,host:Host,post:Post){
  const {session,pendantId,n,clientKind}=e.open;
  e.host=host;
  e.peer=host.open({session,pendantId,n,kind:clientKind,features:5,ticks:e.book,admitted:()=>e.allowed,
    send:row=>command(post,session,row),repeat:row=>command(post,session,row,'rt'),
    event:({code,arg})=>post({kind:'event',session,code,arg})});
  if(e.path) e.peer.path(e.path,e.direct);
  e.peer.update();
}

function accepts(e:Entry,path:number){
  return e.direct && e.allowed && e.path===path;
}

function records(e:Entry,m:Extract<Input,{kind:'records'}>,post:Post,valid:boolean){
  const {peer}=e;
  if(!peer) return;
  const current=valid && accepts(e,m.pathGen);
  for(const row of m.records){
    if(row.id===1) peer.update();
    if(row.id===17) peer.disarm(Number(row['armId']));
    if(row.id===6) command(post,m.session,peer.query(Number(row['cmdId'])));
    if(!current) continue;
    // unpack validated all fields. Only these two channel/record pairs can move.
    if(row.id===2 && m.channel==='rt') peer.receive(row as unknown as Parameters<Peer['receive']>[0],m.pathGen);
    if(row.id===16 && m.channel==='cmd'){
      delete e.answer;
      const reply=peer.arm(row as unknown as Parameters<Peer['arm']>[0],m.pathGen);
      if(reply && reply!==e.answer) command(post,m.session,reply);
    }
  }
}

function transition(e:Entry,m:Input){
  if(m.kind==='path' && (m.pathGen>e.path || (m.pathGen===e.path && !m.direct))){
      e.path=m.pathGen;
      e.direct=m.direct;
      e.allowed=false;
      e.peer?.path(m.pathGen,m.direct);
    }
    if(m.kind==='admission' && e.path===m.pathGen){
      e.allowed=e.direct && m.allowed;
      e.peer?.update();
    }
}

export function controlClients(post:Post,host:()=>Host|undefined){
  const entries=new Map<string,Entry>();
  function sync(){
    const current=host();
    for(const [session,e] of entries){
      if(e.retired) continue;
      if(e.host && e.host!==current){
        // Never recreate the command or gesture history under an existing nonce.
        e.retired=true;
        post({kind:'close',session,reason:1});
        continue;
      }
      if(current && !e.peer) attach(e,current,post);
      const gesture=e.peer?.gesture??0;
      if(gesture!==e.gesture){
        e.gesture=gesture;
        post({kind:'gesture',session,gesture});
      }
    }
  }
  function receive(m:Input,book:TickBook,valid:boolean){
    if(!('session' in m)) return;
    if(m.kind==='open' && m.features===5)
      entries.set(m.session,{book,open:m,path:0,direct:false,allowed:false,gesture:0});
    const e=entries.get(m.session);
    if(!e) return;
    if(m.kind==='close'){
      e.peer?.close();
      entries.delete(m.session);
      return;
    }
    sync();
    if(e.retired) return;
    transition(e,m);
    if(m.kind==='received') e.peer?.received();
    if(m.kind==='records') records(e,m,post,valid);
    sync();
  }
  function result(session:string,row:Receipt){
    const entry=entries.get(session);
    if(!entry) return;
    entry.answer=row;
    command(post,session,row);
  }
  function release(session:string,target:number){
    const peer=entries.get(session)?.peer;
    return target?peer?.release(target):peer?.end();
  }
  return {sync,receive,result,release};
}

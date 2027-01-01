import {Receiver} from '../../../../packages/pendant-wire/src/receiver.ts';
import {Sender} from '../../../../packages/pendant-wire/src/frames.ts';
import type {Context} from '../../../../packages/pendant-wire/src/packing.ts';
import type {Bytes} from '../cloud/pendantV2/crypto.ts';
import {directPath,type DirectPath} from './directPath.ts';
import type {Signal} from './signals.ts';
import type {Route} from './relayStops.ts';
import type {Owner} from './watchLink.ts';

export class InvalidFrame extends Error {}
type Room=NonNullable<ReturnType<Owner['add']>>;
type Row={id:number;probe?:unknown;tickSeq?:unknown};
type Endpoint=ReturnType<Route['open']>;
type Options={
  seal:ConstructorParameters<typeof Sender>[0];
  open:ConstructorParameters<typeof Receiver>[0];
  control:(row:Row)=>void;
  session:(row:Row)=>void;
  fail:()=>void;
  features:number;
};

function outgoing(room:Room,options:Options){
  const sender=new Sender(options.seal,options.fail);
  let axes=0,closed=false;
  let direct:DirectPath|undefined;
  const ctx=(channel:Context['channel'],from:string)=>({channel,from,axes,features:options.features});
  async function tick(gen:number,row:Row){
    const bytes=await sender.send(ctx('rt','pc'),[row]);
    if(closed || typeof bytes==='string') return;
    return direct?.tick(gen,Number(row.probe),bytes);
  }
  async function repeat(row:Row){
    if(!direct?.up()) return;
    const gen=direct.generation();
    const bytes=await sender.send(ctx('rt','pc'),[row]);
    if(!closed && typeof bytes!=='string') direct.send('rt',gen,bytes);
  }
  function deliver(bytes:Bytes,directSent:boolean,duplicate:boolean){
    if(directSent && !duplicate) return;
    if(!room.send(bytes) && !directSent) throw Error('Closed');
  }
  async function send(...rows:unknown[]){
    if(closed) throw Error('Closed');
    const id=(rows.at(-1) as Row).id;
    const path=direct?.up() && id!==84?direct:null;
    const gen=path?.generation();
    const label=id===65 || id===66?'rt':'cmd';
    const bytes=await sender.send(ctx(path?label:'relay','pc'),rows);
    if(bytes==='InvalidFrame') throw new InvalidFrame();
    if(closed || typeof bytes==='string') throw Error('Closed');
    const delivered=path?.send(label,gen!,bytes);
    deliver(bytes,!!delivered,id===66);
  }
  return {ctx,send,tick,repeat,setAxes(n:number){axes=n;},attach(path:DirectPath){direct=path;},close(){closed=true;}};
}

export function traffic(room:Room,options:Options){
  const out=outgoing(room,options);
  let stopped=false;
  let path:DirectPath|undefined;
  let endpoint:Endpoint|undefined;
  function dispatch(row:Row,channel:Context['channel'],gen:number){
    if(stopped) return;
    if(channel==='relay') return room.dispatchRelay(row,r=>{
      if(r.id===37) path?.answer(r as unknown as Signal);
      else options.session(r);
    },r=>{endpoint?.record('relay',gen,r);options.control(r);});
    // A sealed Stop is independent of path freshness, including on a misplaced bulk frame.
    if(row.id===4 || row.id===17) return room.dispatchDirect(channel==='rt'?'rt':'cmd',row,r=>{
      if(r.id===17) endpoint?.record('cmd',gen,r);
      options.control(r);
    });
    if(channel==='bulk' || !path?.current(gen)) return;
    if(row.id===36 && channel==='cmd') return options.session(row);
    room.dispatchDirect(channel,row,r=>{
      if(r.id===1 && channel==='rt'){
        path?.keep(gen,Number(r.probe),Number(r.tickSeq));
        endpoint?.keep(gen,r);
      }
      if(path?.up()) endpoint?.record(channel,gen,r);
      options.control(r);
    });
  }
  const receiver=new Receiver(options.open,{
    received:()=>{if((options.features & ~32)===5) endpoint?.received();},
    deliver:(rows,c,g)=>{
      rows.forEach(row=>dispatch(row,c,g));
      if(c==='relay' && !stopped) path?.relayActivity();
    },
    reply:(row,_kind,c,g)=>dispatch(row,c,g),
    end:()=>{if(!stopped) options.fail();},
  });
  function input(channel:Context['channel'],gen:number,bytes:Bytes){
    return receiver.receive(out.ctx(channel,'phone'),gen,bytes).catch(options.fail);
  }
  function start(route?:Endpoint){
    if(!route?.page) return;
    endpoint=route;
    const active=path=directPath(route.page,{input,state:route.state,failed:options.fail,signal:out.send});
    out.attach(active);
    route.direct.network=()=>active.network();
    route.direct.tick=(g,row)=>{
      void out.tick(g,row).then(sent=>{if(sent && active.current(g)) route.ready(g);},options.fail);
    };
  }
  return {send:out.send,repeat:out.repeat,setAxes:out.setAxes,start,
    relayLost:()=>path?.relayLost()??false,
    receive:(bytes:Bytes)=>input('relay',1,bytes),
    close(){stopped=true;path?.close();out.close();receiver.close();},
  };
}

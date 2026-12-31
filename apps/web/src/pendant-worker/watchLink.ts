import type {Route} from './relayStops.ts';
import {JobDelivery,JobProjection} from '../../../../packages/pendant-wire/src/jobInfo.ts';
import {Receiver} from '../../../../packages/pendant-wire/src/receiver.ts';
import {Sender} from '../../../../packages/pendant-wire/src/frames.ts';
import {aes,type Bytes} from '../cloud/pendantV2/crypto.ts';
import type {hostRooms} from '../cloud/pendantV2/host.ts';
import {statusHub} from '../cloud/pendantV2/statusRate.ts';
import type {WatchSample} from '../pendant/report.ts';

export type Owner=Parameters<Parameters<typeof hostRooms>[3]>[0];
class InvalidFrame extends Error {}
type Room=NonNullable<ReturnType<Owner['add']>>;
type Report=WatchSample['status'] & Pick<WatchSample,'ended'> & {
  job:ReturnType<JobProjection['update']>;info:WatchSample['info']|null};
function disconnected(machine:number,seq:number){
  return {id:65,seq,machine,revision:0,state:0,probe:0,links:2,gate:1,
    trust:0,valid:0,posAge:0,x:0,y:0,z:0,feed:0,override:0,progress:0,jobRun:0,
    gesture:0,outputs:0,homed:0};
}
export function reports(post:(mark:number)=>void,rejected:()=>void){
  const projection=new JobProjection();
  const hub=statusHub<Report>(post);
  let machine=0;
  function publish(sample:WatchSample|null,mark:number){
    if(sample){
      machine=sample.info.machine;
      hub.publish({...sample.status,info:sample.info,job:projection.update(sample.status,sample.jobName),ended:sample.ended},mark);
    }else{
      hub.publish({info:null,job:null,ended:null,...disconnected(machine,1)},mark);
    }
  }
  return {...hub,publish,rejected};
}

type Row={id:number;probe?:unknown;opId?:unknown};
type Hub=ReturnType<typeof reports>;
type Keys={sendKey:Bytes;receiveKey:Bytes};

async function importKeys(keys:Keys){
  try{return await Promise.all([aes(keys.sendKey),aes(keys.receiveKey)]);}
  finally{keys.sendKey.fill(0);keys.receiveKey.fill(0);}
}

type Endpoint=ReturnType<Route['open']>;
function controls(send:(row:unknown)=>Promise<void>,hub:Hub,fail:()=>void){
  let endpoint:Endpoint|undefined;
  let stream:ReturnType<Hub['open']>|undefined;
  function probe(value:number){
    stream?.probe(value);
    hub.mark();
  }
  return {
    start(write:(sample:Report)=>Promise<void>,initial:number,route?:Endpoint){
      endpoint=route;
      stream=hub.open(write,fail);
      probe(initial);
    },
    receive(row:Row){
      if(row.id===1 && stream) probe(Number(row.probe));
      if(row.id!==4) return;
      if(endpoint) return endpoint.request(row);
      const resume=stream?.stopPending();
      void send({id:66,opId:row.opId,phase:4,applied:0}).then(resume,fail);
    },
    close(){endpoint?.close();stream?.close();},
  };
}

export async function watchLink(keys:Keys,room:Room,hub:Hub,fail:()=>void){
  const [outgoing,incoming]=await importKeys(keys);
  const sender=new Sender(outgoing.seal);
  const ctx={axes:0,features:0,channel:'relay' as const};
  let stopped=false,seq=0;
  let wake!:(row:Row)=>void;
  const hello=new Promise<Row>(resolve=>{wake=resolve;});
  async function send(...rows:unknown[]){
    if(stopped) throw new Error('Closed');
    const bytes=await sender.send({...ctx,from:'pc'},rows);
    if(bytes==='InvalidFrame') throw new InvalidFrame();
    if(stopped || typeof bytes==='string' || !room.send(bytes)) throw new Error('Closed');
  }
  const control=controls(send,hub,fail);
  function session(row:Row){
    if(row.id===35) wake(row);
    if(row.id===36) fail();
  }
  function dispatch(row:Row){
    if(!stopped) room.dispatchRelay(row,session,control.receive);
  }
  const receiver=new Receiver(incoming.open,{
    deliver:rows=>rows.forEach(dispatch),reply:dispatch,end:()=>{if(!stopped) fail();},
  });
  const delivery=new JobDelivery();
  let observed=0;
  async function report({info,job,ended,...status}:Report){
    const batch=[];
    if(info){
      ctx.axes=info.axes;
      batch.push({...info,seq:++seq});
    }
    const file=delivery.take(job,performance.now());
    if(file) batch.push({...file.record,seq:++seq});
    const ending=ended && ended.jobRun===observed;
    const next=ending || !info?0:status.jobRun || observed;
    if(ending) batch.push({id:70,seq:++seq,code:6,arg:ended.arg});
    batch.push({...status,seq:++seq});
    try{await send(...batch);observed=next;}
    catch(error){
      // Packing rejected the report before sealing. Never retry a seal failure.
      if(!(error instanceof InvalidFrame)) throw error;
      hub.rejected();
      if(file){
        try{await send(...batch.filter(row=>row.id!==72));observed=next;return;}
        catch(second){
          if(!(second instanceof InvalidFrame)) throw second;
          delivery.take(null,0);
        }
      }
      observed=0;
      await send(disconnected(0,++seq));
    }
  }
  return {
    hello,send,
    receive(bytes:Bytes){void receiver.receive({...ctx,from:'phone'},1,bytes).catch(fail);},
    start(probe:number,endpoint?:Endpoint){control.start(report,probe,endpoint);},
    close(){
      stopped=true;
      wake({id:0});
      control.close();
      receiver.close();
    },
  };
}

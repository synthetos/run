import type {Limits} from '../cloud/pendantV2/peerGrants.ts';
import type {Route} from './relayStops.ts';
import {JobDelivery,JobProjection} from '../../../../packages/pendant-wire/src/jobInfo.ts';
import {InvalidFrame,traffic} from './watchTraffic.ts';
import {aes,type Bytes} from '../cloud/pendantV2/crypto.ts';
import type {hostRooms} from '../cloud/pendantV2/host.ts';
import {statusHub} from '../cloud/pendantV2/statusRate.ts';
import type {WatchSample} from '../pendant/report.ts';

export type Owner=Parameters<Parameters<typeof hostRooms>[3]>[0];
type Room=NonNullable<ReturnType<Owner['add']>>;
type Report=WatchSample['status'] & Pick<WatchSample,'ended'|'stopKind'> & {
  job:ReturnType<JobProjection['update']>;info:WatchSample['info']|null};
function statusRows(status:WatchSample['status'],stopKind:Report['stopKind'],features:number){
  const row=gestureStatus(status);
  return stopKind && (features & 32) ? [{id:74,statusSeq:status.seq,...stopKind},row] : [row];
}

function gestureStatus(status:WatchSample['status']){
  const valid=status.gesture?status.valid|16:status.valid&~16;
  return {...status,valid};
}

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
      const {status,stopKind,info,ended,jobName}=sample;
      const job=projection.update(status,jobName);
      hub.publish({...status,...(stopKind?{stopKind}:{}),info,job,ended},mark);
    }else{
      hub.publish({info:null,job:null,ended:null,...disconnected(machine,1)},mark);
    }
  }
  return {...hub,publish,rejected};
}

type Row={id:number;probe?:unknown;opId?:unknown};
type Hub=ReturnType<typeof reports>;
type Keys={features:number;sendKey:Bytes;receiveKey:Bytes};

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
  let seq=0;
  let wake!:(row:Row)=>void;
  const hello=new Promise<Row>(resolve=>{wake=resolve;});
  const control=controls(row=>wire.send(row),hub,fail);
  function session(row:Row){
    if(row.id===35) wake(row);
    if(row.id===36) fail();
  }
  const wire=traffic(room,{seal:outgoing.seal,open:incoming.open,features:keys.features,fail,session,control:control.receive});
  const {send}=wire;
  const delivery=new JobDelivery();
  let observed=0;
  let route:Endpoint|undefined;
  function output(row:Row,repeat:boolean){
    if(row.id===68){
      // The room can narrow the machine's grant. It cannot mint a generation
      // for this session: Arm names the exact one the machine published.
      const grant=row as unknown as Limits;
      room.setGrants(grant);
      if(room.caps!==grant.caps && (grant.caps&16)) return;
    }
    const record=row.id===70?{...row,seq:++seq}:row;
    void (repeat?wire.repeat(record):send(record)).catch(fail);
  }
  let identified:(()=>void)|undefined;
  // Packing may reject a batch before sealing. Never retry a seal or delivery failure.
  async function packed(rows:unknown[]){
    try{await send(...rows);return true;}
    catch(error){
      if(!(error instanceof InvalidFrame)) throw error;
      return false;
    }
  }
  async function report({info,job,ended,stopKind,...status}:Report){
    const batch=[];
    if(info){
      wire.setAxes(info.axes);
      batch.push({...info,seq:++seq});
    }
    const file=delivery.take(job,performance.now());
    if(file) batch.push({...file.record,seq:++seq});
    const ending=ended && ended.jobRun===observed;
    const next=ending || !info?0:status.jobRun || observed;
    if(ending) batch.push({id:70,seq:++seq,code:6,arg:ended.arg});
    batch.push(...statusRows({...status,...(info && route?.status()),seq:++seq},stopKind,keys.features));
    if(!await packed(batch)){
      hub.rejected();
      if(!file || !await packed(batch.filter(row=>row.id!==72))){
        if(file) delivery.take(null,0);
        observed=0;
        await send(disconnected(0,++seq));
        return;
      }
    }
    observed=next;
    if(info) machineDelivered();
  }
  function machineDelivered(){
    const notify=identified;
    identified=undefined;
    notify?.();
  }
  return {
    hello,send,
    receive:wire.receive,relayLost:wire.relayLost,
    start(probe:number,endpoint?:Endpoint,onMachine?:()=>void){
      identified=onMachine;
      route=endpoint;
      if(route) route.direct.output=output;
      control.start(report,probe,endpoint);
      wire.start(endpoint);
    },
    close(){
      wire.close();
      wake({id:0});
      control.close();
    },
  };
}

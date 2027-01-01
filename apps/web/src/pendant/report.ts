import type {LiveView} from '../workspace/model.ts';
import {pendantAxes,pendantPosition} from './axes.ts';
import {finishedCycle} from './finishedCycle.ts';
import {pendantView} from './pendantView.ts';

type Message=NonNullable<LiveView['message']>;
const states={disconnected:0,initializing:1,idle:2,running:3,held:4,jogging:5,homing:6,probing:7,
  programStop:4,end:2,softAlarm:9,alarm:9,shutdown:10,panic:10,interlock:10,unknown:11,stale:11};

// Mirrors DEFAULT_TIMINGS.staleAfterMs. Keep the machine implementation out of the page.
const enquiryMs=2000;
function limits({lag,snapshot}:Message){
  const silenceMs=snapshot.link.silenceMs;
  const silence=Number.isFinite(silenceMs)?Math.max(0,Math.min(60000,Math.floor(silenceMs))):0;
  const busy=!!snapshot.live.hold || ['held','running','homing'].includes(snapshot.live.machineClass??'');
  if(lag.redMs===Infinity && busy && silence>0){
    return {lagMs:silence,staleMs:Math.min(60000,silence+enquiryMs)};
  }
  return {lagMs:Math.floor(silence*0.8),staleMs:silence};
}

export function machineLabel(title:string|null){
  const encoder=new TextEncoder();
  let name='';
  for(const c of title?.trim() || 'TinyG'){
    if(/[\p{Cc}\p{Cs}]/u.test(c) || (!name && c==='\ufeff')) continue;
    if(encoder.encode(name+c).length>48) break;
    name+=c;
  }
  return name||'TinyG';
}

function information(message:Message,axes:number,machine:number,title:string|null){
  const encoder=new TextEncoder();
  const name=machineLabel(title);
  return {id:71,seq:1,machine,axes,units:message.dro.marker?.units==='in'?2:1,
    ...limits(message),
    limitsKnown:0,minX:0,minY:0,minZ:0,maxX:0,maxY:0,maxZ:0,spindle:0,spindleControl:0,
    coolant:128,name,length:encoder.encode(name).length};
}

function programmed(message:Message,state:number,jobRun:number){
  const speed=message.snapshot.live.feed;
  if(state!==3 || !jobRun || message.dro.units!=='mm' || typeof speed!=='number' ||
    !Number.isFinite(speed) || speed<0 || speed>100000) return null;
  return Math.round(speed*1000);
}

function coordinates(message:Message,state:number){
  const revision=state>=9?undefined:message.revision;
  return {revision:revision??0,flag:revision===undefined?0:128};
}

function positionSample(view:LiveView,report:ReturnType<typeof pendantView>,now:number){
  const age=Math.ceil((view.message!.dro.marker?.ageMs??Infinity)+Math.max(0,now-view.receivedAt));
  const position=states[report.state]<9 && age>=0 && age<65535 && report.position?.every(v=>Math.abs(v)<=100000)
    ? report.position:null;
  return {position,posAge:position?age:0};
}

function percent(value:number|null){
  return value!==null && value>=0 && value<=100?value:null;
}

function reportedState(state:keyof typeof states,snapshot:Message['snapshot']){
  if(state!=='programStop' || !finishedCycle(snapshot)) return states[state];
  const job=snapshot.job;
  const active=job && !['ready','loading','blocked','done','stopped','failed'].includes(job.phase);
  return active?states.programStop:states.idle;
}

function status(view:LiveView,info:ReturnType<typeof information>,jobRun:number,now:number){
  const {snapshot}=view.message!;
  const held=snapshot.job?.phase==='paused' || !!snapshot.live.hold;
  const report=pendantView(view,held?'held':null,now);
  const state=reportedState(report.state,snapshot);
  const {revision,flag}=coordinates(view.message!,state);
  const {position,posAge}=positionSample(view,report,now);
  const feed=programmed(view.message!,state,jobRun);
  const progress=jobRun && state<9?percent(report.progress):null;
  const valid=flag | Number(!!position) | (Number(feed!==null)<<1) | (Number(progress!==null)<<3);
  const [x,y,z]=position?.map(v=>Math.round(v*1000))??[0,0,0];
  return {id:65,seq:1,machine:info.machine,revision,state,probe:0,links:2,gate:1,
    trust:position?Number(posAge>=info.lagMs):0,valid,posAge,
    ...pendantPosition(info.axes,{valid,x:x!,y:y!,z:z!}),feed:feed??0,
    override:0,progress:(progress??0)*100,jobRun:progress===null?0:jobRun,gesture:0,outputs:0,homed:0};
}

function runs(){
  let previous='',run=0;
  let source='';
  let ended:{jobRun:number;arg:number}|null=null;
  function clear(){previous='';run=0;ended=null;return null;}
  function update({snapshot,jobRun=0}:Message,lock:string){
    const job=snapshot.job;
    const identity=JSON.stringify([lock,snapshot.epoch,job?.id,job?.startedAt]);
    const arg=job && ['done','stopped','failed'].indexOf(job.phase)+1;
    const current=JSON.stringify([lock,snapshot.epoch]);
    if(source!==current) clear();
    source=current;
    if(!jobRun || job?.startedAt==null || arg){
      if(arg && previous===identity) ended={jobRun:run,arg};
      previous='';
      run=0;
    }else{
      previous=identity;
      ended=null;
      run=jobRun;
    }
    return {jobRun:run,ended};
  }
  return {clear,update};
}

function confirmedStop({base,job}:Message['snapshot'],row:ReturnType<typeof status>){
  // Before the first move, the board may still report idle at a job stop.
  if(base!=='PROGRAM_PAUSED' || ![2,4].includes(row.state)) return;
  if(job?.phase==='programStop') return {kind:1,tool:0};
  const tool=job?.toolChange && (job.toolChange.tool??0);
  if(job?.phase==='toolChange' && typeof tool==='number' && Number.isInteger(tool) && tool>=0 && tool<=0xffffffff){
    return {kind:2,tool};
  }
  return undefined;
}

export function reportSource(lockFor:(board:string)=>string){
  const jobs=runs();
  let board:string|undefined;
  let digest:Promise<ArrayBuffer>|undefined;
  return async(view:LiveView,name:string|null,lock:string|undefined,now:number)=>{
    const {message,readout}=view;
    if(!message || message.observer || message.snapshot.base==='NOT_CONNECTED' ||
        !message.snapshot.identity?.id || lock!==lockFor(message.snapshot.identity.id)) return jobs.clear();
    const axes=pendantAxes({settings:readout.settings,reading:['idle','reading','incomplete'].includes(readout.phase.kind)});
    if(!axes) return jobs.clear();
    if(board!==lock){
      board=lock;
      digest=crypto.subtle.digest('SHA-256',new TextEncoder().encode(lock));
    }
    const {jobRun,ended}=jobs.update(message,lock);
    const machine=new DataView(await digest!).getUint32(0,true) || 1;
    const info=information(message,axes,machine,name);
    const row=status(view,info,jobRun,now);
    const stopKind=confirmedStop(message.snapshot,row);
    return {info,ended,status:row,...(stopKind?{stopKind}:{}),jobName:message.snapshot.job?.name??''};
  };
}
export type WatchSample=NonNullable<Awaited<ReturnType<ReturnType<typeof reportSource>>>>;

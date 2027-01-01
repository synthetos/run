import {sessionSettings,type MachineSession} from '@synthetos/machine';

type Axis='x'|'y'|'z';
type State=MachineSession['state'];
type Values=Readonly<Record<string,unknown>>;
const unknown={reason:17} as const;
const tokens=['unit','x','y','z'] as const;

export function holdLimits(values:Values,axes:readonly Axis[]){
  if(!axes.length) return unknown;
  let jm=Infinity,vm=Infinity,fr=Infinity;
  for(const axis of axes){
    const jerk=values[axis+'jm'],velocity=values[axis+'vm'],feed=values[axis+'fr'];
    if(!positive(jerk) || jerk>100000 || !positive(velocity) || !positive(feed)) return unknown;
    jm=Math.min(jm,jerk);
    vm=Math.min(vm,velocity);
    fr=Math.min(fr,feed);
  }
  return {jm,vm,fr};
}
function positive(value:unknown):value is number{
  return typeof value==='number' && Number.isFinite(value) && value>0;
}

function metricBuild(s:State){
  const fb=s.identity?.fb;
  return s.classification?.mode==='full' && s.classification.dialectId==='tinyg-en' &&
    typeof fb==='number' && Number.isFinite(fb) && fb>=450.07;
}

function ready(s:State){
  if(s.base!=='IDLE_HOMED' && s.base!=='IDLE_UNHOMED') return false;
  if(!metricBuild(s)) return false;
  if(s.settingWrite && s.settingWrite.phase!=='done') return false;
  if(s.job && !['done','stopped','failed'].includes(s.job.phase)) return false;
  return !s.motion && !s.writing && !s.queue.length && !s.expected.length && !s.overlays.includes('LOST');
}

// A group cached before the write, including an individual key's read-back,
// cannot supply this batch. Linear jerk in inches may have rounded up.
export function measured(s:State,before:State['values']):Values{
  const {values}=s;
  if(tokens.some(k=>values[k]===before[k] || values[k]?.status!==0)) return {};
  if(!metricBuild(s) || values['unit']?.value!==1) return {};
  return sessionSettings('tinyg-en',{x:values['x']!,y:values['y']!,z:values['z']!});
}

export function pendantReads(session:MachineSession){
  let epoch=-1,write=-1;
  let before:State['values']|undefined;
  let sample:Values|undefined;
  let scheduled=false,closed=false;
  function observe(){
    const s=session.state;
    const next=s.settingWrite?.id??0;
    if(epoch!==s.epoch || write!==next || !metricBuild(s) || s.base==='NOT_CONNECTED' || s.overlays.includes('LOST')){
      epoch=s.epoch;
      write=next;
      sample=undefined;
      before=undefined;
    }
    if(sample || scheduled || !ready(s)) return;
    if(before){
      sample=measured(s,before);
      before=undefined;
      return;
    }
    // Never dispatch from a reducer notification. Recheck the idle gate on the next turn.
    scheduled=true;
    queueMicrotask(()=>{
      scheduled=false;
      if(closed || !ready(session.state)) return;
      before=session.state.values;
      if(!session.read(tokens).allowed) sample={};
    });
  }
  const stop=session.subscribe(observe);
  observe();
  return {close(){closed=true;stop();},forAxes:(axes:readonly Axis[])=>holdLimits(sample??{},axes)};
}

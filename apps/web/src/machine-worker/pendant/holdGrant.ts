import type {ArmGate} from './armGate.ts';
import type {TickBook} from './ticks.ts';
import type {holdLimits} from './limits.ts';

type Limits=ReturnType<typeof holdLimits>;
type Conditions={
  kind:number;features:number;axes:number;limits:Limits;percent:number;
  staging:boolean;admitted:boolean;locked:boolean;safe:boolean;direct:boolean;quality:boolean;
};

const stops=Object.freeze({caps:7,capX:0,capY:0,capZ:0,stepMax:0,wheelSteps:0,holdMs:0,maxHold:0,armIdle:0});

// Whole mm/min, using the conservative full braking term in §3.8.
// A lower override may never increase the commanded speed.
export function holdSpeed(limits:Limits,percent:number){
  if('reason' in limits) return 0;
  const {jm,vm,fr}=limits;
  if(![jm,vm,fr,percent].every(v=>Number.isFinite(v) && v>0) || jm>100000) return 0;
  let low=0,high=500;
  while(low<high){
    const v=Math.ceil((low+high)/2);
    if(v*415/60000 + v*Math.sqrt(v/(jm*1e6))<=5) low=v;
    else high=v-1;
  }
  return Math.floor(Math.min(low,vm,fr)/Math.max(1,percent/100));
}

function eligible(c:Conditions){
  return c.staging && c.admitted && c.locked && c.safe && c.direct && c.quality;
}

export function holdGrant(c:Conditions){
  if(c.kind!==2 && c.kind!==3) return null;
  if(!eligible(c)) return stops;
  if((c.features&5)!==5 || !Number.isInteger(c.axes) || c.axes<1 || c.axes>7) return stops;
  const speed=1000*holdSpeed(c.limits,c.percent);
  if(!speed) return stops;
  return {caps:23,capX:c.axes&1?speed:0,capY:c.axes&2?speed:0,capZ:c.axes&4?speed:0,
    maxHold:30,stepMax:10000,wheelSteps:0,armIdle:300,holdMs:250};
}

type Grant=NonNullable<ReturnType<typeof holdGrant>>;
type Source={session:string;ticks:TickBook;read():Conditions;send(row:Grant & {id:68;gen:number}):void};
type ArmRow={cmdId:number;machine:number;grantGen:number;tickSeq:number;challenge:readonly number[]};

// Isolated staging adapter. No sender is installed on the production port.
// All paths for one session share the same gate, TickBook and grant generation.
export function controlPhone(gate:ArmGate,source:Source){
  const {ticks}=source;
  let path=0,up=false,gen=0,closed=false;
  let current:Grant|null=null;
  function sample(now:number){
    const c=source.read();
    return {...c,direct:c.direct && up,quality:ticks.quality(now).hold && c.quality};
  }
  function matches(next:Grant|null,previous=current){
    return !!next && !!previous && (Object.keys(previous) as (keyof Grant)[]).every(key=>previous[key]===next[key]);
  }
  // Published caps follow quality. Keep a separate identity for the permissions
  // behind them, so a transient quality loss cannot hide a real settings change.
  let policy:{grant:Grant|null;reset:number}|undefined;
  const phone=gate.open(source.session,now=>{
    const c=sample(now);
    const grant=holdGrant({...c,quality:true});
    if(!policy || policy.reset!==ticks.reset || !matches(grant,policy.grant)) policy={grant,reset:ticks.reset};
    return {policy,kind:c.kind,features:c.features,path,grant:gen,caps:matches(holdGrant(c)) ? current!.caps : 0,
      direct:c.direct,quality:c.quality,known:!('reason' in c.limits)};
  },()=>ticks.advance());

  function refresh(now:number){
    if(closed) return;
    const next=holdGrant(sample(now));
    if(!next){close();return;}
    if(matches(next)){
      gate.check(now);
      return;
    }
    if(gen===0xffffffff){close();return;}
    current=next;
    gen++;
    ticks.raise();
    gate.check(now);
    source.send({...next,id:68,gen});
  }
  function close(){
    closed=true;
    phone.close();
  }
  function change(next:number,direct:boolean,now:number){
    if(closed || next<path || (next===path && (direct || !up))) return;
    path=next;
    up=direct;
    ticks.path(next,direct);
    refresh(now);
  }
  function arm(row:ArmRow,generation:number,now:number){
    if(closed) return;
    const echo=ticks.echo(generation,row,now);
    refresh(now);
    if(closed) return;
    return phone.arm({...row,channel:'cmd',path:generation,
      age:echo?.age??Infinity,current:echo?.current===true},now);
  }
  return {path:change,refresh,arm,close,disarm:phone.disarm,frame:phone.frame,query:phone.query};
}

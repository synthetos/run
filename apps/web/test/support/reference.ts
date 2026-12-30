import {encode} from '../../../../packages/pendant-wire/src/index.ts';
import {Scheduler} from '../../../../packages/pendant-wire/src/scheduler.ts';
import type {Item} from '../../../../packages/pendant-wire/src/rotation.ts';
import type {Timeline} from './timeline.ts';
import type {SimStore} from './simStore.ts';
import {ReferenceState} from './referenceState.ts';
import {ReferenceStops} from './referenceStops.ts';
import {ReferenceMotion} from './referenceMotion.ts';

import {ReferenceControl} from './referenceControl.ts';
type Frame={ms:number;path:string;id:number;bytes:number[]};

const paths=['direct','relay'] as const;

// Scenario defaults: app, two healthy paths, all grants, fixed X axis and feed.
// Trace times are relative pendant-monotonic milliseconds. Bytes are unsealed records.
export class Pendant{
  readonly sim:Timeline;
  readonly trace:Frame[]=[];
  readonly #origin:number;
  readonly queue=new Scheduler('phone',[...paths]);
  readonly view=new ReferenceState();
  readonly motion=new ReferenceMotion();
  readonly stops=new ReferenceStops(this.queue);
  readonly control:boolean;
  readonly arm:ReferenceControl;
  #override=0;
  #slot=0;

  constructor(sim:Timeline,control=true){
    this.sim=sim;
    this.control=control;
    this.arm=new ReferenceControl(this);
    this.#origin=sim.now('phone');
  }
  get ms(){return this.sim.now('phone')-this.#origin;}
  status(seq:number,gate:number,probe=1,posAge=0){
    this.snapshot({seq,gate,probe,posAge,valid:257,machine:1,x:0,y:0,z:1});
  }
  snapshot(s:{seq:number;gate:number;probe:number;posAge:number;valid:number;machine:number;x:number;y:number;z:number}){
    if(this.arm.mode==='closed'||!this.view.status(s.seq,s.probe,s.posAge,s))return;
    this.arm.status(s.gate);
  }

  hello(store:SimStore,n:number,crash?:'before'|'after'){
    const bytes=new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0,n,true);
    store.save('phone',bytes,()=>{
      const read=store.read();
      if(read?.length===4&&read.every((v,i)=>v===bytes[i]))this.send({id:35,probe:this.view.probe(this.ms)});
    },crash);
  }

  send(r:Item){
    const status=this.queue.offer('direct',r,this.ms);
    this.pump();
    return status;
  }
  #record(path:string,r:Item){
    const bytes=encode('phone',r,7);
    if(!bytes)throw new Error('invalid reference record '+r.id);
    if(r.id===6)this.arm.queried(Number(r.cmdId));
    this.trace.push({ms:this.ms,path,id:r.id,bytes:Array.from(bytes)});
  }
  pump(){
    if(this.arm.mode==='closed')return;
    for(const path of paths){
      for(let b=this.queue.take(path,this.ms);b;b=this.queue.take(path,this.ms)){
        for(const r of b.records)this.#record(path,r);
      }
    }
  }

  down(pointer:number,where:'pad'|'wheel'|'outside'){
    const allow=this.arm.mode==='armed'&&!this.view.waiting&&this.view.fresh(this.ms);
    if(this.motion.down(pointer,where,allow,this.ms))this.#release();
  }
  up(pointer:number){if(this.motion.up(pointer))this.#release();}
  ended(id:number){if(this.motion.active?.id===id)this.motion.active=null;}
  #release(){
    if(!this.motion.active)return;
    const id=this.motion.active.id;
    this.motion.active=null;
    this.stop(3,id);
  }
  stop(action:number,target=0){
    if(this.arm.mode==='closed'||!this.control&&action!==1&&action!==4)return;
    if(action!==3)this.motion.active=null;
    this.stops.press(action,this.view.machine,target,this.ms);
    this.pump();
  }
  sample(percent?:number){
    if(this.arm.mode==='closed')return;
    this.arm.queries();
    if(this.arm.mode==='disarming'){this.pump();return;}
    if(this.motion.active&&(!this.view.fresh(this.ms)||this.ms-this.motion.active.start>=30000))this.#release();
    if(this.ms<this.#slot){this.pump();return;}
    this.#slot=this.ms+50;
    const probe=this.view.probe(this.ms);
    const machine=this.view.machine;
    if(percent!==undefined&&this.arm.mode==='armed'){
      this.#release();
      this.queue.offer('direct',{id:5,seq:++this.#override,machine,which:1,percent,...this.view.echo},this.ms);
    }
    const r:Item={...this.motion.fields(),probe,...this.view.echo};
    if(r.id!==1)r.machine=machine;
    this.send(r);
  }
}

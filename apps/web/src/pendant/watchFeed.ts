import type {PhoneControl} from './pairPage.ts';
import {noteInvalidReport} from './reportHealth.ts';
import {effect,type ReadonlySignal} from '@preact/signals';
import type {LiveView} from '../workspace/model.ts';
import {reportSource} from './report.ts';

export type Feed={
  worker?:()=>Worker|null;
  view:ReadonlySignal<LiveView>;
  locks:ReadonlySignal<{own:readonly string[]}>;
  machine:ReadonlySignal<{name:string|null}>;
};

export function watchFeed(feed:Feed,lockFor:(board:string)=>string,directPage?:(worker:Worker)=>()=>void,control?:(state:PhoneControl)=>void){
  const read=reportSource(lockFor);
  return (worker:Worker)=>{
    const device=feed.worker?.();
    if(device){
      const {port1,port2}=new MessageChannel();
      device.postMessage({kind:'pendant-port'},[port1]);
      worker.postMessage({kind:'pendant-port'},[port2]);
    }
    const detach=device?directPage?.(worker):undefined;
    let mark=0,revision=0,last=-Infinity;
    let previous:{message:LiveView['message'];key:string;at:number}|undefined;
    function publish(){
      if(!mark) return;
      const id=++revision;
      const at=performance.now();
      const view=feed.view.peek();
      const name=feed.machine.peek().name;
      const own=feed.locks.peek().own;
      const capture=mark;
      const lock=own.length===1?own[0]:undefined;
      void read(view,name,lock,at)
        .catch(()=>null).then(sample=>{
          if(id!==revision) return;
          // A new worker snapshot always wins, even at the same coordinates.
          // A DRO repaint of the same snapshot matters only at a trust or
          // validity boundary, on a fresh probe or after a heartbeat interval.
          const key=JSON.stringify([capture,lock,name,sample?.info?.axes,sample?.status?.state,
            sample?.status?.trust,sample?.status?.valid]);
          if(previous && previous.message===view.message && key===previous.key && at-previous.at<1000) return;
          previous={message:view.message,key,at};
          worker.postMessage({mark:capture,sample});
        });
    }
    const listen=({data}:MessageEvent)=>{
      if(data?.kind==='phoneControl'){
        const {owner,needsFirmware}=data;
        if(owner===null || owner==='unknown' || (typeof owner==='string' && /^[0-3]$/.test(owner)))
          control?.({owner,needsFirmware:needsFirmware===true});
        return;
      }
      if(data?.invalidWatchReport===true) noteInvalidReport();
      if(!Number.isSafeInteger(data?.mark) || data.mark<=mark) return;
      mark=data.mark;
      const now=performance.now();
      if(now-last>=100){last=now;publish();}
    };
    worker.addEventListener('message',listen);
    const stop=effect(()=>{
      void feed.view.value;
      void feed.locks.value;
      void feed.machine.value;
      publish();
    });
    return ()=>{
      control?.({owner:null,needsFirmware:false});
      detach?.();
      revision++;
      stop();
      worker.removeEventListener('message',listen);
    };
  };
}

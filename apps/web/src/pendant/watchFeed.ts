import {directPage} from './directPage.ts';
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

export function watchFeed(feed:Feed,lockFor:(board:string)=>string){
  const read=reportSource(lockFor);
  return (worker:Worker)=>{
    const device=feed.worker?.();
    if(device){
      const {port1,port2}=new MessageChannel();
      device.postMessage({kind:'pendant-port'},[port1]);
      worker.postMessage({kind:'pendant-port'},[port2]);
    }
    const detach=device?directPage(worker):undefined;
    let mark=0,revision=0,last=-Infinity;
    function publish(){
      if(!mark) return;
      const id=++revision;
      last=performance.now();
      const own=feed.locks.peek().own;
      const capture=mark;
      void read(feed.view.peek(),feed.machine.peek().name,own.length===1?own[0]:undefined,last)
        .catch(()=>null).then(sample=>{
          if(id===revision) worker.postMessage({mark:capture,sample});
        });
    }
    const listen=({data}:MessageEvent)=>{
      if(data?.invalidWatchReport===true) noteInvalidReport();
      if(!Number.isSafeInteger(data?.mark) || data.mark<=mark) return;
      mark=data.mark;
      if(performance.now()-last>=100) publish();
    };
    worker.addEventListener('message',listen);
    const stop=effect(()=>{
      void feed.view.value;
      void feed.locks.value;
      void feed.machine.value;
      publish();
    });
    return ()=>{
      detach?.();
      revision++;
      stop();
      worker.removeEventListener('message',listen);
    };
  };
}

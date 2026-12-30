import type { MachineSession } from '@synthetos/machine';

type Projection=Readonly<Record<string,number>>;

// A projected change or a fresh position observation wakes the single machine
// stream. Age advancing with the clock alone is not a new observation.
export function watchMachine<T extends Projection>(session:MachineSession,project:()=>T,
  publish:(s:T)=>void,failed:(error:unknown)=>void){
  let live=session.snapshot.live;
  let previous:Projection=project();
  const publisher=watchPublisher(async()=>publish(project()),error=>{unsubscribe();failed(error);});
  const unsubscribe=session.subscribe(next=>{
    try{
      const value:Projection=project();
      if(next.live.posAt!==live.posAt || next.live.mpoAt!==live.mpoAt ||
         next.live.xyzAt!==live.xyzAt || next.live.lastRxAt!==live.lastRxAt ||
         Object.keys(value).some(key=>key!=='posAge' && value[key]!==previous[key])) publisher.changed();
      live=next.live;
      previous=value;
    }catch(error){publisher.close();queueMicrotask(()=>{unsubscribe();failed(error);});}
  });
  return {changed:publisher.changed,close(){unsubscribe();publisher.close();}};
}

// One per watched machine. Capture the current projection at publish time,
// including its original report time and newest observed mark. Never enqueue
// snapshots or throw a consumer failure into a MachineSession callback.
export function watchPublisher(publish:()=>Promise<void>,failed:(reason:unknown)=>void){
  let closed=false;
  let busy=false;
  let dirty=true;
  let last=-Infinity;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let due=Infinity;

  function schedule(){
    if(closed || busy) return;
    const at=last+(dirty?100:1000);
    if(timer!==undefined && due<=at) return;
    clearTimeout(timer);
    due=at;
    timer=setTimeout(flush,Math.max(0,Math.ceil(at-performance.now())));
  }
  function close(){
    closed=true;
    clearTimeout(timer);
  }
  async function flush(){
    timer=undefined;
    if(closed) return;
    if(performance.now()<due) return schedule();
    busy=true;
    dirty=false;
    last=performance.now();
    try{await publish();}
    catch(error){close();failed(error);}
    finally{busy=false;schedule();}
  }
  schedule();
  return {changed(){dirty=true;schedule();},close};
}

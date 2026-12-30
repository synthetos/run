type Status={valid:number;probe:number;posAge:number};
type Sample<T>={status:T;mark:number};
type Sink<T>=(value:T)=>Promise<void>;

function probeMap(){
  const entries=new Map<number,{probe:number;at:number}>();
  let fresh:number|undefined;
  return {
    probe(value:number){fresh=value;},
    record(mark:number,at:number){
      if(fresh===undefined) return;
      entries.set(mark,{probe:fresh,at});
      fresh=undefined;
      if(entries.size>256) entries.delete(entries.keys().next().value!);
    },
    lookup(mark:number,now:number){
      for(const [key,value] of entries){
        if(now-value.at<=2000) break;
        entries.delete(key);
      }
      return entries.get(mark)?.probe;
    },
    clear(){entries.clear();fresh=undefined;},
  };
}

// The sink starts sealing synchronously. Stop work blocks only new starts.
function stream<T extends Status>(send:Sink<T>,failed:(e:unknown)=>void,remove:()=>void){
  const probes=probeMap();
  let latest:Sample<T>|undefined;
  let busy=false,closed=false,dirty=false,stops=0;
  let last=-Infinity;
  let timer:ReturnType<typeof setTimeout>|undefined;
  function schedule(){
    clearTimeout(timer);
    if(!latest || busy || closed || stops) return;
    const delay=last+(dirty?100:1000)-performance.now();
    timer=setTimeout(flush,Math.max(0,Math.ceil(delay)));
  }
  function close(){
    closed=true;
    clearTimeout(timer);
    latest=undefined;
    probes.clear();
    remove();
  }
  async function flush(){
    const now=performance.now();
    if(closed || !latest || busy || stops) return;
    if(now-last<(dirty?100:1000)) return schedule();
    const {status,mark}=latest;
    const probe=probes.lookup(mark,now);
    last=now;
    busy=true;
    dirty=false;
    try{
      // The probe round trip already bounds queueing after capture (§3.12).
      await send({...status,probe:probe??0,
        valid:probe===undefined?status.valid&~256:status.valid|256});
    } catch(error){close();failed(error);}
    finally{busy=false;schedule();}
  }
  function stopPending(){
    stops++;
    clearTimeout(timer);
    let done=false;
    return ()=>{if(!done){done=true;stops--;schedule();}};
  }
  return {close,stopPending,probe:probes.probe,record:probes.record,
    offer(sample:Sample<T>){latest=sample;dirty=true;schedule();}};
}

// One hub per machine port. Marks are local metadata, never wire fields.
export function statusHub<T extends Status>(post?:(mark:number)=>void){
  const sessions=new Set<ReturnType<typeof stream<T>>>();
  let cached:Sample<T>|undefined;
  let mark=0,last=-Infinity;
  let trailing:ReturnType<typeof setTimeout>|undefined;
  function drop(){
    cached=undefined;
    clearTimeout(trailing);
    trailing=undefined;
  }
  function open(send:Sink<T>,failed:(e:unknown)=>void){
    const s=stream(send,failed,()=>{
      sessions.delete(s);
      if(!sessions.size) drop();
    });
    sessions.add(s);
    if(cached) s.offer(cached);
    return {probe:s.probe,stopPending:s.stopPending,close:s.close};
  }
  function publish(status:T,n:number){
    if(!Number.isInteger(n) || n<0 || n>mark) throw new RangeError('Status mark');
    cached={status:{...status},mark:n};
    for(const s of sessions) s.offer(cached);
  }
  function nextMark(){
    const now=performance.now();
    clearTimeout(trailing);
    trailing=undefined;
    if(now-last<40){
      trailing=setTimeout(nextMark,Math.ceil(40-(now-last)));
      return mark;
    }
    if(mark===0xffffffff) throw new RangeError('Status mark exhausted');
    last=now;
    mark++;
    for(const s of sessions) s.record(mark,now);
    post?.(mark);
    return mark;
  }
  return {open,publish,mark:nextMark,close(){
    for(const s of sessions) s.close();
    drop();
  }};
}

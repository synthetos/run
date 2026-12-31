import type {SessionSnapshot} from '@synthetos/machine';

const runs=new WeakMap<object,{epoch:number;start:number;id:number}>();

// The page receives a projection. It cannot select the target checked at dispatch.
export function workerJobRun(session:{readonly snapshot:SessionSnapshot}){
  const {epoch,job}=session.snapshot;
  if(job?.startedAt==null || ['stopped','failed','done'].includes(job.phase)){
    runs.delete(session);
    return 0;
  }
  const last=runs.get(session);
  if(last?.epoch===epoch && last.start===job.startedAt) return last.id;
  const id=crypto.getRandomValues(new Uint32Array(1))[0]||1;
  runs.set(session,{epoch,start:job.startedAt,id});
  return id;
}

// Observe every session change, including changes between coalesced page reports.
export function coordinates(){
  const fields=['coor','hom','ofs','g92','g54','g55','g56','g57','g58','g59'];
  let revision=crypto.getRandomValues(new Uint32Array(1))[0]!;
  let previous:string|undefined;
  return ({epoch,values,live,motion}:SessionSnapshot)=>{
    const next=JSON.stringify([epoch,live.coor,live.home,motion?.op==='home',
      ...fields.map(key=>values[key]?.status===0?values[key].value:null)]);
    if(previous!==undefined && previous!==next) revision=(revision+1)>>>0;
    previous=next;
    return revision;
  };
}

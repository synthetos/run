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

import { Scheduler } from '../src/scheduler.ts';
import type { Item } from '../src/rotation.ts';

export function trace(side:'phone'|'pc',steps:unknown[][]){
  const s=new Scheduler(side,['direct','relay']);
  return steps.map(([at,path,r,buffer])=>{
    if(path==='terminal')return s.terminal(Number(r))??null;
    if(path==='confirm')return s.confirmDisarm(Number(r))??null;
    if(path==='result')return s.result(Number(r))??null;
    if(path!=='direct'&&path!=='relay')throw new Error('path');
    if(r)return s.offer(path,r as Item,Number(at),buffer===true);
    return s.take(path,Number(at),Number(buffer??0))??null;
  });
}

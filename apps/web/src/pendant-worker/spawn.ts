import type {RunTrustedTypes} from '../security/tt.ts';
import workerUrl from './pair.worker.ts?worker&url';

export function pairingSpawner(tt:RunTrustedTypes|null){
  if(!tt) return null;
  return ()=>new Worker(tt.workerScriptUrl(workerUrl) as unknown as string,{type:'module',name:'pendant-pair'});
}

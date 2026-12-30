import type { PairStore, Scope, Snapshot } from './pairStore.ts';

const table='pairs';
function open(factory:IDBFactory) {
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const request=factory.open('run-pendant-v2',1);
    let blocked=false;
    request.onblocked=()=>{blocked=true;reject(new Error('Storage blocked'));};
    request.onerror=()=>reject(request.error);
    request.onupgradeneeded=()=>request.result.createObjectStore(table);
    request.onsuccess=()=>{
      if(blocked) request.result.close();
      else resolve(request.result);
    };
  });
}

// Keep the non-extractable CryptoKey in structured clone storage. No JSON fallback.
export function browserPairs(factory:IDBFactory=indexedDB):PairStore {
  async function transact(scope:Scope,next?:Snapshot) {
    const key=[scope.partition,scope.side];
    const db=await open(factory);
    try {
      return await new Promise<Snapshot|null>((resolve,reject)=>{
        const tx=db.transaction(table,next?'readwrite':'readonly',{durability:'strict'});
        const store=tx.objectStore(table);
        const query=store.get(key);
        tx.onabort=()=>reject(new Error('Pairing write aborted'));
        tx.oncomplete=()=>resolve((query.result as Snapshot|undefined)??null);
        query.onsuccess=()=>{
          if(!next) return;
          const prior=query.result as Snapshot|undefined;
          if(next.revision!==(prior?.revision??0)+1) return tx.abort();
          try {store.put(next,key);} catch {tx.abort();}
        };
      });
    } finally {db.close();}
  }
  return {read:scope=>transact(scope),async commit(scope,next){await transact(scope,next);}};
}

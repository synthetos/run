import {readSession} from '../cloud/account.ts';
import {hostRooms} from '../cloud/pendantV2/host.ts';
import {pairAndroid} from './pairAndroid.ts';

const live=new AbortController();
let answer:((yes:boolean)=>void)|undefined;
let started=false;
const post=(value:unknown)=>globalThis.postMessage(value);
async function check(subject:string){
  const account=(await readSession()).signedIn;
  if(!account?.pendantV2 || !account.canConnect || account.subject!==subject) throw new Error('Unavailable');
  return {subject,pendantV2:true as const};
}
async function pair(subject:string){
  if(location.protocol!=='https:' || location.host!=='staging.run.synthetos.com' || !navigator.locks) throw new Error('Unavailable');
  const grant=await check(subject);
  const name='synthetos-pendant:'+subject;
  if((await navigator.locks.query()).held?.some(row=>row.name===name)) return post({phase:'elsewhere'});
  const wait=setTimeout(()=>live.abort(),10000);
  let entered=false;
  try{
    await hostRooms(grant,live.signal,navigator.locks,host=>{
      entered=true;
      clearTimeout(wait);
      const run=async()=>{
        const book=host.pairings;
        const data=await book.load(Date.now());
        if(data && data.peers.length>=4) return post({phase:'full'});
        const saved=await pairAndroid(book,{
          signal:live.signal,origin:location.origin,pcName:'Run',
          show:matrix=>post(matrix?{phase:'qr',matrix}:{phase:'pairing'}),
          async compare(code,kind){
            const yes=await new Promise<boolean>(resolve=>{answer=resolve;post({phase:'compare',code,kind});});
            if(yes) await check(subject);
            return yes;
          },
        });
        const names=data?.peers.filter(p=>p.state==='confirmed').map(p=>p.name)??[];
        post({phase:'saved',names:[...names,saved.name]});
      };
      void run().catch(()=>post({phase:'notSaved'})).finally(()=>live.abort());
    });
    if(!entered) post({phase:'elsewhere'});
  }finally{clearTimeout(wait);}
}

globalThis.onmessage=({data})=>{
  if(typeof data==='boolean'){
    const resolve=answer;
    answer=undefined;
    resolve?.(data);
  }else if(!started && typeof data?.subject==='string' && data.subject){
    started=true;
    void pair(data.subject).catch(()=>post({phase:'notSaved'}));
  }
};

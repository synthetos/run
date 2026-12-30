import {readSession} from '../cloud/account.ts';
import {hostRooms} from '../cloud/pendantV2/host.ts';
import type {PairBook} from '../cloud/pendantV2/pairBook.ts';
import {pairAndroid} from './pairAndroid.ts';

type Host=Parameters<Parameters<typeof hostRooms>[3]>[0];
type Dialog={ticket:number; control:AbortController; answer?: (yes:boolean)=>void};
const live=new AbortController();
let dialog:Dialog|undefined;
let ready:Promise<Host>|undefined;
let subject='';
let last=0;

async function check(){
  const account=(await readSession()).signedIn;
  if(!account?.pendantV2 || !account.canConnect || account.subject!==subject) throw new Error('Unavailable');
  return {subject,pendantV2:true as const};
}

async function acquire(resolve:(host:Host)=>void){
  if(location.protocol!=='https:' || location.host!=='staging.run.synthetos.com' || !navigator.locks) throw new Error('Unavailable');
  const grant=await check();
  const name='synthetos-pendant:'+subject;
  if((await navigator.locks.query()).held?.some(row=>row.name===name)) throw new Error('elsewhere');
  const wait=setTimeout(()=>live.abort(),10000);
  try{
    await hostRooms(grant,live.signal,navigator.locks,host=>{
      clearTimeout(wait);
      void host.pairings.load(Date.now()).then(()=>resolve(host),()=>host.close());
    });
    throw new Error('elsewhere');
  }finally{clearTimeout(wait);}
}

function start(){
  const result=new Promise<Host>((resolve,reject)=>{
    void acquire(resolve).catch(error=>{
      reject(error);
      live.abort();
      dialog?.answer?.(false);
    });
  });
  // A tab may never open the dialog. The request still observes any failure.
  void result.catch(()=>{});
  return result;
}

function post(d:Dialog,message:object){
  if(dialog===d) globalThis.postMessage({...message,ticket:d.ticket});
}

async function pair(d:Dialog,book:PairBook){
  const signal=AbortSignal.any([live.signal,d.control.signal]);
  await check();
  signal.throwIfAborted();
  const data=await book.load(Date.now());
  signal.throwIfAborted();
  if(data && data.peers.length>=4) return post(d,{phase:'full'});
  const saved=await pairAndroid(book,{
    signal,origin:location.origin,pcName:'Run',
    show:matrix=>post(d,matrix?{phase:'qr',matrix}:{phase:'pairing'}),
    async compare(code,kind){
      signal.throwIfAborted();
      const yes=await new Promise<boolean>(resolve=>{d.answer=resolve;post(d,{phase:'compare',code,kind});});
      if(yes) await check();
      return yes && !signal.aborted;
    },
  });
  const names=data?.peers.filter(p=>p.state==='confirmed').map(p=>p.name)??[];
  post(d,{phase:'saved',names:[...names,saved.name]});
}

async function run(d:Dialog){
  try{
    const host=await ready;
    if(!host || dialog!==d) return;
    await pair(d,host.pairings);
  }catch(error){
    post(d,{phase:error instanceof Error && error.message==='elsewhere'?'elsewhere':'notSaved'});
  }finally{
    if(dialog===d) dialog=undefined;
  }
}

function request(data:{ticket:number; start?:boolean; cancel?:boolean; answer?:boolean}){
  const ticket=data?.ticket;
  if(!ready || !Number.isSafeInteger(ticket)) return;
  if(data.start===true && ticket>last && !dialog){
    last=ticket;
    dialog={ticket,control:new AbortController()};
    void run(dialog);
  }else if(dialog && dialog.ticket===ticket){
    if(data.cancel===true){
      dialog.control.abort();
      dialog.answer?.(false);
      dialog=undefined;
    }else if(typeof data.answer==='boolean'){
      const resolve=dialog.answer;
      delete dialog.answer;
      resolve?.(data.answer);
    }
  }
}

globalThis.onmessage=({data})=>{
  if(!ready && typeof data?.subject==='string' && data.subject){
    subject=data.subject;
    ready=start();
    return;
  }
  request(data);
};

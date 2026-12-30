import {watchHost} from './watchHost.ts';
let watch:ReturnType<typeof watchHost>|undefined;
import {readSession} from '../cloud/account.ts';
import {hostRooms} from '../cloud/pendantV2/host.ts';
import type {PairBook} from '../cloud/pendantV2/pairBook.ts';
import {pairAndroid} from './pairAndroid.ts';

type Host=Parameters<Parameters<typeof hostRooms>[3]>[0];
type Dialog={ticket:number; control:AbortController; answer?: (yes:boolean)=>void};
const live=new AbortController();
let dialog:Dialog|undefined;
let host:Host|undefined;
let waiting=false;
let busyElsewhere=false;
let opening:ReturnType<typeof setTimeout>|undefined;
let subject='';
let last=0;

async function check(){
  const account=(await readSession()).signedIn;
  if(!account?.pendantV2 || !account.canConnect || account.subject!==subject) throw new Error('Unavailable');
  return {subject,pendantV2:true as const};
}

async function acquire(hostSessions:boolean){
  if(location.protocol!=='https:' || location.host!=='staging.run.synthetos.com' || !navigator.locks) throw new Error('Unavailable');
  const grant=await check();
  const name='synthetos-pendant:'+subject;
  waiting=true;
  busyElsewhere=!!(await navigator.locks.query()).held?.some(row=>row.name===name);
  if(busyElsewhere) dismiss('elsewhere');
  await hostRooms(grant,live.signal,navigator.locks,owner=>{
    const queued=busyElsewhere;
    waiting=busyElsewhere=false;
    const timeout=setTimeout(()=>owner.close(),10000);
    const granted=queued?check():Promise.resolve();
    void granted.then(()=>owner.pairings.load(Date.now())).then(data=>{
      if(live.signal.aborted) return;
      host=owner;
      if(hostSessions){
        watch=watchHost(owner,mark=>globalThis.postMessage({mark}));
        void watch.restore(data).then(()=>{
          if(!live.signal.aborted && host===owner) globalThis.postMessage({ready:true});
        }).catch(()=>owner.close());
      }
      if(dialog) void run(dialog,owner);
    }).catch(()=>owner.close()).finally(()=>clearTimeout(timeout));
  });
}

function dismiss(phase:'elsewhere'|'notSaved'){
  clearTimeout(opening);
  if(!dialog) return;
  post(dialog,{phase});
  dialog.control.abort();
  dialog.answer?.(false);
  dialog=undefined;
}

function restart(){
  watch?.close();
  watch=undefined;
  host=undefined;
  live.abort();
  dismiss('notSaved');
  globalThis.postMessage({restart:true});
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
  // The peer is already durable. Session failures restart hosting only.
  if(watch) void book.load(Date.now()).then(next=>watch?.restore(next)).catch(()=>host?.close());
}

async function run(d:Dialog,owner:Host){
  clearTimeout(opening);
  try{
    await pair(d,owner.pairings);
  }catch(error){
    post(d,{phase:error instanceof Error && error.message==='elsewhere'?'elsewhere':'notSaved'});
  }finally{
    if(dialog===d) dialog=undefined;
  }
}

function begin(ticket:number){
  last=ticket;
  dialog={ticket,control:new AbortController()};
  if(host) void run(dialog,host);
  else if(busyElsewhere) dismiss('elsewhere');
  else opening=setTimeout(()=>dismiss(waiting?'elsewhere':'notSaved'),10000);
}

function request(data:{ticket:number; start?:boolean; cancel?:boolean; answer?:boolean}){
  const ticket=data?.ticket;
  if(!subject || live.signal.aborted || !Number.isSafeInteger(ticket)) return;
  if(data.start===true && ticket>last && !dialog){
    begin(ticket);
  }else if(dialog && dialog.ticket===ticket){
    if(data.cancel===true){
      clearTimeout(opening);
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
  if(!subject && typeof data?.subject==='string' && data.subject){
    subject=data.subject;
    void acquire(data.watch===true).then(restart,restart);
    return;
  }
  if(watch && Number.isSafeInteger(data?.mark) && 'sample' in data){
    watch.publish(data.sample,data.mark);
    return;
  }
  request(data);
};

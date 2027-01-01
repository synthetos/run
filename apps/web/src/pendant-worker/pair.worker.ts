import {PHONE_CONTROL} from '../machine-worker/pendant/controlSwitch.ts';
import {pauseChannel,relayStops,type Route} from './relayStops.ts';
let route:Route|undefined;
import {browserPairs} from '../cloud/pendantV2/browserPairs.ts';
import {CodeExpired,scannedTwice} from '../cloud/pendantV2/pairSocket.ts';
import {watchHost} from './watchHost.ts';
let watch:ReturnType<typeof watchHost>|undefined;
import {readSession} from '../cloud/account.ts';
import {hostRooms} from '../cloud/pendantV2/host.ts';
import type {PairBook} from '../cloud/pendantV2/pairBook.ts';
import type {Scope} from '../cloud/pendantV2/pairStore.ts';
import {pairAndroid} from './pairAndroid.ts';

type Host=Parameters<Parameters<typeof hostRooms>[3]>[0];
type Choice={revision?:number;index?:number};
type Dialog={ticket:number;control:AbortController;answer?:(digits:string|null)=>void;choose?:(choice:Choice)=>void};
const live=new AbortController();
let dialog:Dialog|undefined;
let host:Host|undefined;
let waiting=false;
let busyElsewhere=false;
let opening:ReturnType<typeof setTimeout>|undefined;
let subject='';
let last=0;
let machineName='';

function digits(d:Dialog,expected:string,name?:string){
  return new Promise<boolean>((resolve,reject)=>{
    let left=3;
    d.answer=value=>{
      if(value!==null && !/^[0-9]{6}$/.test(value)) return;
      if(value!==null && value!==expected && --left){
        post(d,{phase:'digits',left,...(name?{name}:{})});
        return;
      }
      delete d.answer;
      if(!left) reject(new Error('wrong'));
      else resolve(value===expected);
    };
    post(d,{phase:'digits',left,...(name?{name}:{})});
  });
}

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
        let reported=false;
        watch=watchHost(owner,mark=>globalThis.postMessage({mark}),()=>{
          if(!reported) globalThis.postMessage({invalidWatchReport:true});
          reported=true;
        },route);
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
  dialog.answer?.(null);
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

async function manage(d:Dialog,book:PairBook,signal:AbortSignal){
  await check();
  signal.throwIfAborted();
  let data=await book.load(Date.now());
  let revision=0;
  while(data){
    signal.throwIfAborted();
    const peers=data.peers.filter(p=>p?.state==='confirmed');
    if(!revision && !peers.length) break;
    const full=data.peers.length>=4;
    const rows=route?.control?route.show(peers).map((row,i)=>({...row,createdAt:peers[i]!.createdAt})):peers.map(({name,lastUsedAt,createdAt})=>({name,lastUsedAt,createdAt}));
    revision++;
    const index=await new Promise<number>((resolve,reject)=>{
      const cancel=()=>reject(signal.reason);
      signal.addEventListener('abort',cancel,{once:true});
      d.choose=choice=>{
        if(choice.revision!==revision || !Number.isSafeInteger(choice.index)) return;
        const i=choice.index!;
        if(i===-1?full:!peers[i]) return;
        signal.removeEventListener('abort',cancel);
        delete d.choose;
        resolve(i);
      };
      post(d,{phase:'list',revision,rows,full});
    });
    await check();
    signal.throwIfAborted();
    if(index===-1) break;
    const id=peers[index]!.id;
    try{
      if(watch) await watch.remove(id);
      else await book.remove(id);
    }catch{
      // A write can fail before or after commit. Re-read before offering another choice.
      await check();
    }
    signal.throwIfAborted();
    data=await book.load(Date.now());
    if(!data) throw new Error('Removal failed');
    if(data.peers.some(peer=>peer.id===id)) await watch?.restore(data);
    else await watch?.removed(id);
  }
  return data;
}

async function pair(d:Dialog,book:PairBook){
  const signal=AbortSignal.any([live.signal,d.control.signal]);
  const data=await manage(d,book,signal);
  signal.throwIfAborted();
  if(data && data.peers.length>=4) return post(d,{phase:'full'});
  const saved=await pairAndroid(book,{
    signal,local:true,origin:location.origin,pcName:machineName||'Run',
    show:matrix=>post(d,matrix?{phase:'qr',matrix}:{phase:'pairing'}),
    async compare(code,_kind,name){
      signal.throwIfAborted();
      const yes=await digits(d,code,name);
      if(yes) await check();
      return yes && !signal.aborted;
    },
  });
  const names=data?.peers.filter(p=>p?.state==='confirmed').map(p=>p.name)??[];
  post(d,{phase:'saved',names:[...names,saved.name]});
  // The peer is already durable. Session failures restart hosting only.
  if(watch) void book.load(Date.now()).then(next=>watch?.restore(next)).catch(()=>host?.close());
}

// A No on either screen is an answer, not a failed save.
function failure(error:unknown){
  const reason=error instanceof Error?error.message:'';
  if(error===scannedTwice) return 'twice';
  if(reason==='wrong') return 'wrong';
  return reason==='elsewhere'?'elsewhere':'notSaved';
}

async function run(d:Dialog,owner:Host){
  clearTimeout(opening);
  try{
    await pair(d,owner.pairings);
  }catch(error){
    if(error instanceof CodeExpired) return post(d,{phase:'expired'});
    post(d,{phase:failure(error)});
  }finally{
    if(dialog===d) dialog=undefined;
  }
}

function begin(ticket:number,name=''){
  machineName=name;
  last=ticket;
  dialog={ticket,control:new AbortController()};
  if(host) void run(dialog,host);
  else if(busyElsewhere) dismiss('elsewhere');
  else opening=setTimeout(()=>dismiss(waiting?'elsewhere':'notSaved'),10000);
}

function request(data:Choice & {ticket:number; start?:boolean; machineName?:string; cancel?:boolean; digits?:string}){
  const ticket=data?.ticket;
  if(!subject || live.signal.aborted || !Number.isSafeInteger(ticket)) return;
  if(data.start===true && ticket>last && !dialog){
    // No watch sample exists before the first phone. Record 81 requires a
    // non-empty value. Local phones omit the 'Run' fallback on screen.
    begin(ticket,data.machineName);
  }else if(dialog && dialog.ticket===ticket){
    if(data.cancel===true){
      clearTimeout(opening);
      dialog.control.abort();
      dialog.answer?.(null);
      dialog=undefined;
    }else if(dialog.choose) dialog.choose(data);
    else if(typeof data.digits==='string') dialog.answer?.(data.digits);
  }
}

// A label lookup may neither take the host lock nor prune the pair book.
async function summary(){
  if(location.protocol!=='https:' || location.host!=='staging.run.synthetos.com') return;
  await check();
  const data=await browserPairs().read({partition:('pendant:'+subject) as Scope['partition'],side:'pc'});
  const phones=!!data?.peers.some(p=>p?.state==='confirmed' && (p.kind===2 || p.kind===3)
    && Date.now()-p.lastUsedAt<30*86400000);
  globalThis.postMessage({phones});
}

function bootstrap(data:{kind?:unknown}|null,ports:readonly MessagePort[]){
  if(!subject && !route && data?.kind==='pendant-port' && ports[0]){
    route=relayStops(ports[0],pauseChannel(),()=>{if(route?.control) globalThis.postMessage(route.report());});
    return true;
  }
  if(!subject && route && data?.kind==='direct-page' && ports[0] && location.protocol==='https:' && location.host==='staging.run.synthetos.com'){
    const broker=ports[0];
    const active=route;
    broker.onmessage=e=>active.event(e.data);
    active.enable(()=>{
      const {port1,port2}=new MessageChannel();
      broker.postMessage('connect',[port2]);
      return port1;
    },PHONE_CONTROL);
    return true;
  }
  return false;
}

globalThis.onmessage=({data,ports})=>{
  if(bootstrap(data,ports)) return;
  if(!subject && typeof data?.subject==='string' && data.subject){
    subject=data.subject;
    if(data.summary===true) return void summary().catch(()=>globalThis.postMessage({phones:false}));
    void acquire(data.watch===true).then(restart,restart);
    return;
  }
  if(watch && Number.isSafeInteger(data?.mark) && 'sample' in data){
    machineName=data.sample?.info?.name??'';
    watch.publish(data.sample,data.mark);
    return;
  }
  request(data);
};

import {pack} from '../../../../../packages/pendant-wire/src/packing.ts';
import type {StopSession} from '../stopService.ts';
import type {bindControlPort,Input} from './port.ts';
import {pageGeneration} from './pageGeneration.ts';
import {ClockGuard} from './clockGuard.ts';
import {TickBook} from './ticks.ts';

type Post=ReturnType<typeof bindControlPort>['post'];
type Frame=Extract<Input,{kind:'records'}>;

// Tick only after applying all records in this authenticated batch.
function echoes({pathGen,records}:Frame,book:TickBook){
  const now=performance.now();
  for(const row of records){
    if(row['tickSeq'] && Array.isArray(row['challenge'])){
      book.echo(pathGen,{tickSeq:Number(row['tickSeq']),challenge:row['challenge']},now);
    }
  }
}
function realtime({pathGen,session,records}:Frame,book:TickBook,post:Post){
  const source=records.find(row=>[1,2,3].includes(row.id));
  if(!source) return;
  const tick=book.tick(pathGen,Number(source['probe']),performance.now());
  if(!tick) return;
  const bytes=pack({from:'pc',channel:'rt',features:4,axes:7},[tick]);
  if(bytes) post({kind:'send',session,class:'state',channel:'rt',pathGen,bytes});
}

export function tickPort(device:StopSession,deadline?:(due:number)=>void,pageMotion?:()=>void){
  const books=new Map<string,TickBook>();
  function clear(){for(const book of books.values()) book.clear();}
  const clock=new ClockGuard(clear);
  let epoch=device.snapshot.epoch,write=device.snapshot.settingWrite?.id;
  function raise(){for(const book of books.values()) book.raise();}
  function check(due?:number){
    const now=performance.now();
    const valid=clock.check(now,Date.now(),due);
    for(const book of books.values()) book.quality(now);
    const snapshot=device.snapshot;
    if(snapshot.epoch!==epoch || snapshot.settingWrite?.id!==write){
      epoch=snapshot.epoch;
      write=snapshot.settingWrite?.id;
      raise();
    }
    return valid;
  }
  let timer:ReturnType<typeof setTimeout>|undefined;
  function schedule(){
    if(!Array.from(books.values()).some(book=>book.direct)){
      clearTimeout(timer);
      timer=undefined;
      return;
    }
    if(timer!==undefined) return;
    const due=performance.now()+20;
    timer=setTimeout(()=>{
      timer=undefined;
      deadline?.(due);
      check(due);
      schedule();
    },20);
  }
  function receive(m:Input,post:Post,dispatch?:(book:TickBook,valid:boolean)=>void){
    const valid=check();
    if(m.kind==='page') clear();
    if(!('session' in m)) return;
    const {session}=m;
    if(m.kind==='open' && (m.features&4)){
      books.set(session,new TickBook({
        // The hold gate subscribes through onRelease.
        release:()=>{},
        end:reason=>post({kind:'close',session,reason}),
      }));
    }
    const book=books.get(session);
    if(!book) return;
    if(m.kind==='path') book.path(m.pathGen,m.direct);
    if(m.kind==='close') books.delete(session);
    if(valid && m.kind==='records' && m.channel==='rt') echoes(m,book);
    dispatch?.(book,valid);
    if(valid && m.kind==='records' && m.channel==='rt') realtime(m,book,post);
    schedule();
  }
  const page=(motion=false)=>{if(motion) pageMotion?.();raise();};
  pageGeneration.set(device,page);
  return {receive,check,raise,quality:(session:string)=>books.get(session)?.quality(performance.now()),dispose(){
    if(pageGeneration.get(device)===page) pageGeneration.delete(device);
    books.clear();
    schedule();
  }};
}

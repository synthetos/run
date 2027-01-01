import { aes, digest, generate, type Bytes } from '../cloud/pendantV2/crypto.ts';
import { open } from '../cloud/pendantV2/pairSocket.ts';
import {modelName} from './modelName.ts';
import { pairCode } from './pairCode.ts';
import { start } from '../cloud/pendantV2/noise.ts';
import type { PairBook } from '../cloud/pendantV2/pairBook.ts';
import type { Local } from '../cloud/pendantV2/pairStore.ts';
import { Sender } from '../../../../packages/pendant-wire/src/frames.ts';
import { Receiver } from '../../../../packages/pendant-wire/src/receiver.ts';

type Ui={local?:boolean;
  origin:string; pcName:string; signal:AbortSignal;
  show(matrix:boolean[][]|null):void;
  compare(code:string,kind:2|3,name?:string):Promise<boolean>;
};
const fresh=()=>crypto.getRandomValues(new Uint8Array(32));
const label=(text:string)=>new TextEncoder().encode('run-pendant v2 '+text);
const ctx={channel:'relay',features:0,axes:7} as const;

type Wire=ReturnType<typeof open>;

async function exchange(w:Wire,local:Local,offer:{room:string;computerApproved:boolean},psk:Bytes) {
  const {room,computerApproved}=offer;
  const handshake=await start({pc:true,mode:'pair',local,room,psk,computerApproved});
  w.send(await handshake.write(new Uint8Array([2,2,0,0,0,0,0,0])));
  const answer=await handshake.read(await w.next());
  const kind=answer[1];
  if(kind!==2 && kind!==3) throw new Error('Unexpected client');
  const nonce=fresh();
  w.send(await handshake.write(nonce));
  const keys=await handshake.finish();
  const sender=new Sender((await aes(keys.sendKey)).seal);
  const rx=await aes(keys.receiveKey);
  keys.receiveKey.fill(0);
  keys.sendKey.fill(0);
  let row:Record<string,unknown>|undefined;
  const receiver=new Receiver(rx.open,{
    end:w.close,deliver(rows){row=rows.length===1?rows[0]:undefined;},
  });
  async function read(id:number){
    row=undefined;
    await receiver.receive({...ctx,from:'phone'},1,await w.next());
    const value=row as Record<string,unknown>|undefined;
    if(value?.['id']!==id) throw new Error('Unexpected pairing record');
    return value;
  }
  async function send(value:unknown){
    const frame=await sender.send({...ctx,from:'pc'},[value]);
    if(typeof frame==='string') throw new Error('Invalid pairing record');
    w.send(frame);
  }
  const phone=new Uint8Array((await read(32))['nonce'] as number[]);
  const commit=await digest(new Uint8Array([...label('sas commit'),...phone]));
  if(!commit.every((v,i)=>v===answer[i+8])) throw new Error('Invalid reveal');
  const hash=await digest(new Uint8Array([...label('sas'),...keys.h,...nonce,...phone]));
  const code=String(new DataView(hash.buffer).getUint32(0)%1000000).padStart(6,'0');
  const model=computerApproved?modelName(kind,answer.subarray(40)):undefined;
  return {read,send,code,kind,...(model?{model}:{}),pub:keys.remote,h:keys.h} as const;
}

export async function confirm(w:Wire,ui:Ui,pair:Awaited<ReturnType<typeof exchange>>,book:PairBook) {
  w.timeout(ui.local?61000:60000);
  const local=async()=>{
    const yes=await (pair.model?ui.compare(pair.code,pair.kind,pair.model):ui.compare(pair.code,pair.kind));
    await pair.send({id:80,answer:yes?1:2});
    if(!yes) throw new Error('Declined');
  };
  const remote=async()=>{
    if((await pair.read(33))['answer']!==1) throw new Error('Declined');
  };
  const both=[local(),remote()] as const;
  const cancelled=new Promise<never>((_,reject)=>{
    w.signal.throwIfAborted();
    // The phone closes right after a No. Finish reading that answer before calling it a lost connection.
    w.signal.addEventListener('abort',()=>{both[1].then(()=>reject(new Error('Closed')),reject);},{once:true});
  });
  await Promise.race([cancelled,Promise.all(both)]);
  w.signal.throwIfAborted();
  if(ui.local) w.saving();
  const name=pair.model??(pair.kind===2?'iPhone':'Android phone');
  const pending=await book.pair({...(ui.local?{computerApproved:true as const}:{}),pub:pair.pub,h:pair.h,kind:pair.kind,name},Date.now());
  try {
    if(!ui.local) w.timeout(10000);
    await pair.send({id:81,pcName:ui.pcName,length:new TextEncoder().encode(ui.pcName).length});
    await pair.read(34);
    w.signal.throwIfAborted();
    const saved=await book.confirm(pending.id,Date.now());
    // Confirmation is durable. A phone may already have closed after its storage ack.
    await pair.send({id:83,reason:1}).catch(()=>{});
    return saved;
  } catch(error){await book.abort(pending.id);throw error;}
}

export async function pairAndroid(book:PairBook,ui:Ui) {
  let data=await book.load(Date.now());
  if(!data){
    await book.create(await generate());
    data=await book.load(Date.now());
  }
  if(!data || data.peers.length>=4) throw new Error('Pairing unavailable');
  const secret=fresh();
  let wire:Wire|undefined;
  try {
    const offer=await pairCode(ui.origin,secret);
    ui.signal.throwIfAborted();
    wire=open(ui,offer);
    await wire.joined();
    offer.matrix=[];
    const pair=await exchange(wire,data.local,{room:offer.room,computerApproved:!!ui.local},secret);
    return await confirm(wire,ui,pair,book);
  } catch(error){throw (ui.local?wire?.signal.reason:undefined)??error;
  } finally {secret.fill(0);wire?.close();}
}
